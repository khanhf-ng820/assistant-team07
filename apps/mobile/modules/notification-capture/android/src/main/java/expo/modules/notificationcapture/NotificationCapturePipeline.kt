package expo.modules.notificationcapture

import java.net.URLEncoder
import kotlin.math.abs

/**
 * Pure-JVM pipeline coordinator for Notification Capture (#210).
 *
 * Evaluates incoming notifications against synced config, allowlist, on-device
 * parser, dedup window, and 24-hour tray, then builds VISIBILITY_PRIVATE
 * confirmation prompt payloads and handles `Bỏ qua` dismissals without launching
 * any Activity or transmitting data over the network.
 */
data class ConfirmationPromptPayload(
  val draft: NotificationCaptureDraft,
  val notificationId: Int,
  val channelId: String,
  val publicTitle: String,
  val publicText: String,
  val privateTitle: String,
  val privateText: String,
  val confirmActionLabel: String,
  val dismissActionLabel: String,
  val deepLinkUri: String,
  val timeoutAfterMs: Long = NotificationCaptureTrayConstants.TRAY_RETENTION_MS,
)

interface NotificationPromptPresenter {
  fun postConfirmationPrompt(payload: ConfirmationPromptPayload): Boolean
  fun postSavedConfirmation(payload: SavedConfirmationPayload): Boolean
  fun postFallbackPrompt(payload: FallbackPromptPayload): Boolean
  fun cancelConfirmationPrompt(notificationId: Int)
  fun cancelAllConfirmationPrompts()
}

/** Formats integer VND using dot thousand separators and `đ` suffix (e.g. `45000L -> "45.000đ"`). */
fun formatIntegerVnd(amount: Long): String {
  val sign = if (amount < 0L) "-" else ""
  val digits = abs(amount).toString()
  val sb = StringBuilder(digits.length + digits.length / 3 + 2)
  sb.append(sign)
  for (i in digits.indices) {
    if (i > 0 && (digits.length - i) % 3 == 0) {
      sb.append('.')
    }
    sb.append(digits[i])
  }
  sb.append('đ')
  return sb.toString()
}

/** Derives a deterministic positive non-zero Android notification ID for a draft ID. */
fun notificationIdForDraft(draftId: String): Int {
  val hash = draftId.hashCode() and 0x7fffffff
  return if (hash == 0) 1 else hash
}

/** Builds the deep-link URI carrying the draft ID for CARENTA to open an editable Capture Draft. */
fun buildCaptureDraftDeepLinkUri(
  draftId: String,
  requiresLargeAmountConfirmation: Boolean = false,
): String {
  val encoded = URLEncoder.encode(draftId, "UTF-8")
  val base = "${NotificationCaptureConstants.DEEP_LINK_SCHEME}://capture/confirm?draftId=$encoded"
  return if (requiresLargeAmountConfirmation) "$base&reason=large_amount" else base
}

/**
 * Builds the confirmation prompt payload enforcing VISIBILITY_PRIVATE redaction:
 * - `publicTitle` / `publicText` omit amount, source, merchant, and category.
 * - `privateTitle` / `privateText` show formatted VND amount, source label, category, and note,
 *   and warn when the amount is unusual for this student (#222).
 */
fun buildConfirmationPromptPayload(
  draft: NotificationCaptureDraft,
  isUnusuallyLarge: Boolean = false,
): ConfirmationPromptPayload {
  val title = "${formatIntegerVnd(draft.amount)} · ${draft.sourceLabel}"
  val text = "${draft.categoryLabel} · ${draft.note}"
  return ConfirmationPromptPayload(
    draft = draft,
    notificationId = notificationIdForDraft(draft.draftId),
    channelId = NotificationCaptureConstants.CHANNEL_ID_CONFIRM,
    publicTitle = NotificationCaptureConstants.PUBLIC_LOCKSCREEN_TITLE,
    publicText = NotificationCaptureConstants.PUBLIC_LOCKSCREEN_TEXT,
    privateTitle = if (isUnusuallyLarge) {
      "${NotificationCaptureConstants.LARGE_AMOUNT_TITLE_PREFIX}: $title"
    } else {
      title
    },
    privateText = if (isUnusuallyLarge) {
      "$text. ${NotificationCaptureConstants.LARGE_AMOUNT_TEXT}"
    } else {
      text
    },
    confirmActionLabel = NotificationCaptureConstants.ACTION_LABEL_CONFIRM,
    dismissActionLabel = NotificationCaptureConstants.ACTION_LABEL_DISMISS,
    deepLinkUri = buildCaptureDraftDeepLinkUri(draft.draftId),
    timeoutAfterMs = NotificationCaptureTrayConstants.TRAY_RETENTION_MS,
  )
}

class NotificationCapturePipeline(
  private val stateStore: NotificationCaptureStateStore,
  private val presenter: NotificationPromptPresenter,
  private val clock: () -> Long = { System.currentTimeMillis() },
) {
  fun handlePostedNotification(raw: RawAndroidNotification): NotificationEvaluationResult {
    val result = stateStore.evaluateAndStoreNotification(
      raw = raw,
      nowMs = clock(),
    )
    if (result is NotificationEvaluationResult.Captured) {
      val payload = buildConfirmationPromptPayload(
        draft = result.draft,
        isUnusuallyLarge = stateStore.isUnusuallyLarge(result.draft.amount),
      )
      presenter.postConfirmationPrompt(payload)
    }
    return result
  }

  /**
   * Handles tapping `Bỏ qua` on a confirmation notification or dismissing from the tray.
   * Cancels the notification and removes the draft locally while preserving dedup
   * fingerprints. Never launches an Activity or calls the backend API.
   */
  fun handleDismissAction(draftId: String?, notificationId: Int? = null): Boolean {
    val resolvedNotificationId = notificationId?.takeIf { it > 0 }
      ?: draftId?.takeIf { it.isNotBlank() }?.let { notificationIdForDraft(it) }
    if (resolvedNotificationId != null) {
      presenter.cancelConfirmationPrompt(resolvedNotificationId)
    }
    if (draftId.isNullOrBlank()) {
      return false
    }
    return stateStore.removeDraft(draftId)
  }

  /**
   * Clears all persisted Notification Capture state on sign-out and cancels
   * every active confirmation prompt tagged with [NotificationCaptureConstants.NOTIFICATION_TAG],
   * including drafts already evicted or expired from the 24-hour tray.
   */
  fun handleSignOutCleanup() {
    stateStore.clearState { activeDrafts ->
      for (draft in activeDrafts) {
        presenter.cancelConfirmationPrompt(notificationIdForDraft(draft.draftId))
      }
    }
    presenter.cancelAllConfirmationPrompts()
  }
}
