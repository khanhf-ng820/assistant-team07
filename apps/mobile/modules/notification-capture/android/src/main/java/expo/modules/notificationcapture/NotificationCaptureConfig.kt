package expo.modules.notificationcapture

import java.net.URI

/**
 * Shared constants for CARENTA Android Notification Capture (#209).
 *
 * Package allowlist matches the 7 v1 retail sources documented in
 * docs/adr/0011-android-notification-capture-and-background-confirmation-boundary.md.
 */
object NotificationCaptureConstants {
  const val PREFS_NAME = "carenta_notification_capture_v1"
  const val KEY_ENABLED = "enabled"
  const val KEY_SIGNED_IN = "signed_in"
  const val KEY_ENABLED_PACKAGES = "enabled_packages"
  const val KEY_API_BASE_URL = "api_base_url"
  const val KEY_LARGE_AMOUNT_THRESHOLD = "large_amount_threshold_vnd"

  const val KEY_TRAY_ITEMS = "tray_items_v1"
  const val KEY_DEDUP_FINGERPRINTS = "dedup_fingerprints_v1"

  const val ACTION_CONFIRM = "expo.modules.notificationcapture.action.CONFIRM"
  const val ACTION_DISMISS = "expo.modules.notificationcapture.action.DISMISS"

  const val CHANNEL_ID_CONFIRM = "carenta_notification_capture_confirm"
  const val NOTIFICATION_TAG = "carenta_capture_draft"
  const val EXTRA_DRAFT_ID = "expo.modules.notificationcapture.extra.DRAFT_ID"
  const val EXTRA_NOTIFICATION_ID = "expo.modules.notificationcapture.extra.NOTIFICATION_ID"
  const val EXTRA_IDEMPOTENCY_KEY = "expo.modules.notificationcapture.extra.IDEMPOTENCY_KEY"
  const val DEEP_LINK_SCHEME = "carenta"

  const val PUBLIC_LOCKSCREEN_TITLE = "CARENTA · Có chi tiêu mới cần xác nhận"
  const val PUBLIC_LOCKSCREEN_TEXT = "Mở khóa để xem chi tiết và xác nhận giao dịch"
  const val PUBLIC_SAVED_TITLE = "CARENTA · Đã ghi chi tiêu"
  const val PUBLIC_SAVED_TEXT = "Mở khóa để xem chi tiết giao dịch"
  const val FALLBACK_TAP_TO_SAVE_TITLE = "Chạm để lưu"
  const val FALLBACK_LARGE_AMOUNT_TITLE = "Số tiền lớn — chạm để xác nhận lại"
  const val SAVED_CONFIRMATION_TIMEOUT_MS = 10_000L
  const val WORK_NAME_CONFIRM_PREFIX = "carenta_confirm_"
  const val LARGE_AMOUNT_TITLE_PREFIX = "Khoản chi lớn"
  const val LARGE_AMOUNT_TEXT = "Lớn hơn hẳn các khoản bạn hay chi, kiểm tra lại trước khi xác nhận nhé."
  const val ACTION_LABEL_CONFIRM = "Xác nhận"
  const val ACTION_LABEL_DISMISS = "Bỏ qua"

  val V1_ALLOWED_PACKAGES: Set<String> =
    NotificationCaptureParserConstants.V1_NOTIFICATION_SOURCES.map { it.packageName }.toSet()
}

interface KeyValueEditor {
  fun putString(key: String, value: String?)
  fun putBoolean(key: String, value: Boolean)
  fun putStringSet(key: String, value: Set<String>)
}

/**
 * Minimal key-value abstraction so configuration and state helpers can be
 * unit tested on the JVM without Android SharedPreferences or Robolectric.
 */
interface KeyValueStore {
  fun getString(key: String): String?
  fun putString(key: String, value: String?)
  fun getBoolean(key: String, defaultValue: Boolean): Boolean
  fun putBoolean(key: String, value: Boolean)
  fun getStringSet(key: String): Set<String>
  fun putStringSet(key: String, value: Set<String>)
  fun edit(block: KeyValueEditor.() -> Unit)
  fun clear()
}

data class NotificationCaptureBridgeConfig(
  val enabled: Boolean,
  val signedIn: Boolean,
  val enabledPackages: Set<String>,
  val apiBaseUrl: String?,
)

/** Trims entries and restricts enabled packages strictly to the v1 allowlist. */
fun sanitizeEnabledPackages(packages: Collection<String>): Set<String> {
  return packages
    .asSequence()
    .map { it.trim() }
    .filter { it in NotificationCaptureConstants.V1_ALLOWED_PACKAGES }
    .toSet()
}

/**
 * Trims and strips trailing slashes from the API base URL.
 * Requires `http` or `https` scheme and a non-empty host; otherwise returns null.
 */
fun normalizeApiBaseUrl(rawUrl: String?): String? {
  val trimmed = rawUrl?.trim()?.trimEnd('/') ?: return null
  if (trimmed.isEmpty()) return null
  val uri = try {
    URI(trimmed)
  } catch (_: Exception) {
    return null
  }
  val scheme = uri.scheme?.lowercase() ?: return null
  if (scheme != "http" && scheme != "https") return null
  if (uri.host.isNullOrBlank()) return null
  return trimmed
}

/**
 * Checks whether [serviceClassName] inside [packageName] appears in Android's
 * colon-separated `enabled_notification_listeners` secure setting value.
 * Supports both full (`pkg/pkg.Service`) and relative (`pkg/.Service`) forms.
 */
fun isNotificationListenerEnabledInSetting(
  flatEnabledListeners: String?,
  packageName: String,
  serviceClassName: String,
): Boolean {
  if (flatEnabledListeners.isNullOrBlank() || packageName.isBlank() || serviceClassName.isBlank()) {
    return false
  }
  val fullEntry = "$packageName/$serviceClassName"
  val relativeEntry = if (serviceClassName.startsWith("$packageName.")) {
    "$packageName/${serviceClassName.removePrefix(packageName)}"
  } else {
    null
  }
  return flatEnabledListeners
    .split(':')
    .map { it.trim() }
    .any { entry -> entry == fullEntry || (relativeEntry != null && entry == relativeEntry) }
}

/**
 * Manages persisted Notification Capture configuration and sign-out cleanup.
 */
class NotificationCaptureStateStore(
  private val store: KeyValueStore,
) {
  fun syncConfig(config: NotificationCaptureBridgeConfig): NotificationCaptureBridgeConfig {
    return synchronized(STATE_LOCK) {
      val sanitizedPackages = sanitizeEnabledPackages(config.enabledPackages)
      val normalizedBaseUrl = normalizeApiBaseUrl(config.apiBaseUrl)

      store.edit {
        putBoolean(NotificationCaptureConstants.KEY_ENABLED, config.enabled)
        putBoolean(NotificationCaptureConstants.KEY_SIGNED_IN, config.signedIn)
        putStringSet(NotificationCaptureConstants.KEY_ENABLED_PACKAGES, sanitizedPackages)
        putString(NotificationCaptureConstants.KEY_API_BASE_URL, normalizedBaseUrl)
      }

      NotificationCaptureBridgeConfig(
        enabled = config.enabled,
        signedIn = config.signedIn,
        enabledPackages = sanitizedPackages,
        apiBaseUrl = normalizedBaseUrl,
      )
    }
  }

  fun readConfig(): NotificationCaptureBridgeConfig {
    return synchronized(STATE_LOCK) {
      NotificationCaptureBridgeConfig(
        enabled = store.getBoolean(NotificationCaptureConstants.KEY_ENABLED, false),
        signedIn = store.getBoolean(NotificationCaptureConstants.KEY_SIGNED_IN, false),
        enabledPackages = sanitizeEnabledPackages(
          store.getStringSet(NotificationCaptureConstants.KEY_ENABLED_PACKAGES)
        ),
        apiBaseUrl = normalizeApiBaseUrl(store.getString(NotificationCaptureConstants.KEY_API_BASE_URL)),
      )
    }
  }

  /** Stores the amount from which a payment is unusual for this student; zero or less turns it off (#222). */
  fun setLargeAmountThreshold(amountVnd: Long) {
    synchronized(STATE_LOCK) {
      store.putString(
        NotificationCaptureConstants.KEY_LARGE_AMOUNT_THRESHOLD,
        if (amountVnd > 0L) amountVnd.toString() else null,
      )
    }
  }

  fun isUnusuallyLarge(amountVnd: Long): Boolean {
    return synchronized(STATE_LOCK) {
      val threshold = store.getString(NotificationCaptureConstants.KEY_LARGE_AMOUNT_THRESHOLD)?.toLongOrNull()
      threshold != null && threshold > 0L && amountVnd >= threshold
    }
  }

  /** Clears synced config, tray drafts, and dedup fingerprints on sign-out. */
  fun clearState(beforeClear: ((List<NotificationCaptureDraft>) -> Unit)? = null) {
    synchronized(STATE_LOCK) {
      if (beforeClear != null) {
        val activeItems =
          deserializeDrafts(store.getString(NotificationCaptureConstants.KEY_TRAY_ITEMS))
        beforeClear(activeItems)
      }
      store.clear()
    }
  }

  fun isCaptureActiveForPackage(packageName: String): Boolean {
    val config = readConfig()
    return config.enabled &&
      config.signedIn &&
      packageName in NotificationCaptureConstants.V1_ALLOWED_PACKAGES &&
      packageName in config.enabledPackages
  }

  private fun readTrayUnlocked(
    nowMs: Long? = null,
    dedupWindowMs: Long = NotificationCaptureTrayConstants.DEFAULT_DEDUP_WINDOW_MS,
  ): NotificationCaptureTrayState {
    val rawItems = deserializeDrafts(store.getString(NotificationCaptureConstants.KEY_TRAY_ITEMS))
    val rawFingerprints =
      deserializeFingerprints(store.getString(NotificationCaptureConstants.KEY_DEDUP_FINGERPRINTS))
    val tray = NotificationCaptureTrayState(items = rawItems, recentFingerprints = rawFingerprints)
    return if (nowMs != null) {
      pruneNotificationCaptureTray(tray, nowMs = nowMs, dedupWindowMs = dedupWindowMs)
    } else {
      tray
    }
  }

  fun readTray(
    nowMs: Long? = null,
    dedupWindowMs: Long = NotificationCaptureTrayConstants.DEFAULT_DEDUP_WINDOW_MS,
  ): NotificationCaptureTrayState {
    return synchronized(STATE_LOCK) {
      readTrayUnlocked(nowMs = nowMs, dedupWindowMs = dedupWindowMs)
    }
  }

  /**
   * Atomically checks active config/allowlist, evaluates the notification against
   * the on-device parser and dedup window, and persists the updated 24-hour tray.
   */
  fun evaluateAndStoreNotification(
    raw: RawAndroidNotification,
    nowMs: Long = raw.postTime,
    dedupWindowMs: Long = NotificationCaptureTrayConstants.DEFAULT_DEDUP_WINDOW_MS,
  ): NotificationEvaluationResult {
    return synchronized(STATE_LOCK) {
      val config = readConfig()
      val currentTray = readTrayUnlocked(nowMs = null, dedupWindowMs = dedupWindowMs)
      if (!config.enabled || !config.signedIn) {
        return@synchronized NotificationEvaluationResult.Ignored(
          reason = "capture_inactive",
          tray = pruneNotificationCaptureTray(currentTray, nowMs, dedupWindowMs),
        )
      }

      val result = evaluateNotificationCapture(
        payload = raw,
        enabledPackages = config.enabledPackages,
        tray = currentTray,
        nowMs = nowMs,
        dedupWindowMs = dedupWindowMs,
      )
      val nextTray = when (result) {
        is NotificationEvaluationResult.Captured -> result.tray
        is NotificationEvaluationResult.Ignored -> result.tray
      }

      store.edit {
        putString(NotificationCaptureConstants.KEY_TRAY_ITEMS, serializeDrafts(nextTray.items))
        putString(
          NotificationCaptureConstants.KEY_DEDUP_FINGERPRINTS,
          serializeFingerprints(nextTray.recentFingerprints),
        )
      }

      result
    }
  }

  /**
   * Finds an active draft by ID in the on-device tray without mutating tray state.
   */
  fun findDraft(draftId: String): NotificationCaptureDraft? {
    return synchronized(STATE_LOCK) {
      val currentItems =
        deserializeDrafts(store.getString(NotificationCaptureConstants.KEY_TRAY_ITEMS))
      currentItems.firstOrNull { it.draftId == draftId }
    }
  }

  /**
   * Removes a draft from the active 24-hour tray while preserving dedup fingerprints
   * so immediate reposts of a dismissed notification remain suppressed.
   */
  fun removeDraft(draftId: String): Boolean {
    return synchronized(STATE_LOCK) {
      val currentItems =
        deserializeDrafts(store.getString(NotificationCaptureConstants.KEY_TRAY_ITEMS))
      val nextItems = currentItems.filterNot { it.draftId == draftId }
      val removed = nextItems.size != currentItems.size
      if (removed) {
        store.edit {
          putString(NotificationCaptureConstants.KEY_TRAY_ITEMS, serializeDrafts(nextItems))
        }
      }
      removed
    }
  }

  companion object {
    private val STATE_LOCK = Any()
  }
}
