package expo.modules.notificationcapture

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets

/**
 * Pure-JVM background 1-tap `Xác nhận` coordinator and HTTP transport (#212).
 *
 * Preserves ADR-0001 (no silent offline write queue, no native Supabase refresh-token
 * rotation) and MU01 (always sends `confirm_large_amount: false`, never auto-bypasses
 * `LARGE_AMOUNT_CONFIRMATION_REQUIRED`).
 */
data class TransactionConfirmHttpRequest(
  val url: String,
  val bearerToken: String,
  val jsonBody: String,
)

sealed class TransactionConfirmHttpResult {
  data class HttpResponse(val statusCode: Int, val body: String) : TransactionConfirmHttpResult()
  data class NetworkFailure(val reason: String) : TransactionConfirmHttpResult()
}

interface TransactionConfirmHttpTransport {
  fun postTransaction(request: TransactionConfirmHttpRequest): TransactionConfirmHttpResult
}

data class SavedConfirmationPayload(
  val draftId: String,
  val notificationId: Int,
  val channelId: String,
  val publicTitle: String,
  val publicText: String,
  val privateTitle: String,
  val privateText: String,
  val timeoutAfterMs: Long = NotificationCaptureConstants.SAVED_CONFIRMATION_TIMEOUT_MS,
)

data class FallbackPromptPayload(
  val draftId: String,
  val notificationId: Int,
  val channelId: String,
  val publicTitle: String,
  val publicText: String,
  val privateTitle: String,
  val privateText: String,
  val deepLinkUri: String,
  val timeoutAfterMs: Long = NotificationCaptureTrayConstants.TRAY_RETENTION_MS,
)

sealed class BackgroundConfirmOutcome {
  data class Saved(val draftId: String) : BackgroundConfirmOutcome()
  data class TapToSaveFallback(val draftId: String, val reason: String) : BackgroundConfirmOutcome()
  data class LargeAmountConfirmationRequired(val draftId: String) : BackgroundConfirmOutcome()
  data class DraftNotFound(val draftId: String) : BackgroundConfirmOutcome()
  data class Cancelled(val draftId: String, val reason: String) : BackgroundConfirmOutcome()
}

private const val MAX_NOTE_LENGTH = 255
private const val MAX_RESPONSE_BYTES = 64 * 1024
private const val HTTP_TIMEOUT_MS = 10_000
private const val ERROR_CODE_LARGE_AMOUNT = "LARGE_AMOUNT_CONFIRMATION_REQUIRED"

/** Deterministic WorkManager unique work name keyed by the draft's `idempotency_key`. */
fun buildConfirmUniqueWorkName(idempotencyKey: String): String =
  "${NotificationCaptureConstants.WORK_NAME_CONFIRM_PREFIX}$idempotencyKey"

/**
 * Serializes a `POST /api/v1/transactions` request body matching `TransactionCreate` schema.
 * Always emits `kind: "expense"` and `confirm_large_amount: false`.
 */
fun serializeConfirmTransactionRequestBody(draft: NotificationCaptureDraft): String {
  val trimmedNote = draft.note.trim().take(MAX_NOTE_LENGTH)
  val sb = StringBuilder()
  sb.append('{')
  sb.append("\"kind\":").appendJsonString("expense").append(',')
  sb.append("\"amount\":").append(draft.amount).append(',')
  sb.append("\"category\":").appendJsonString(draft.category).append(',')
  sb.append("\"date\":").appendJsonString(draft.date).append(',')
  sb.append("\"note\":")
  if (trimmedNote.isEmpty()) {
    sb.append("null")
  } else {
    sb.appendJsonString(trimmedNote)
  }
  sb.append(',')
  sb.append("\"idempotency_key\":").appendJsonString(draft.idempotencyKey).append(',')
  sb.append("\"confirm_large_amount\":false")
  sb.append('}')
  return sb.toString()
}

/** Extracts `error.code` from CARENTA's structured error envelope, or `null` if absent. */
fun extractApiErrorCode(responseBody: String?): String? {
  val root = parseJsonObject(responseBody) ?: return null
  val errorObj = root["error"] as? Map<*, *> ?: return null
  val code = errorObj["code"] as? String ?: return null
  return code.takeIf { it.isNotBlank() }
}

fun buildSavedConfirmationPayload(
  draft: NotificationCaptureDraft,
  notificationId: Int,
): SavedConfirmationPayload {
  return SavedConfirmationPayload(
    draftId = draft.draftId,
    notificationId = notificationId,
    channelId = NotificationCaptureConstants.CHANNEL_ID_CONFIRM,
    publicTitle = NotificationCaptureConstants.PUBLIC_SAVED_TITLE,
    publicText = NotificationCaptureConstants.PUBLIC_SAVED_TEXT,
    privateTitle = "Đã ghi ${formatIntegerVnd(draft.amount)} · ${draft.categoryLabel}",
    privateText = draft.note.ifBlank { "Giao dịch đã được lưu vào CARENTA" },
    timeoutAfterMs = NotificationCaptureConstants.SAVED_CONFIRMATION_TIMEOUT_MS,
  )
}

private fun buildFallbackPromptPayload(
  draft: NotificationCaptureDraft,
  notificationId: Int,
  privateTitle: String,
  requiresLargeAmountConfirmation: Boolean = false,
): FallbackPromptPayload {
  val summary = "${formatIntegerVnd(draft.amount)} · ${draft.categoryLabel}"
  val privateText = draft.note.trim().let { note ->
    if (note.isEmpty()) summary else "$summary · $note"
  }
  return FallbackPromptPayload(
    draftId = draft.draftId,
    notificationId = notificationId,
    channelId = NotificationCaptureConstants.CHANNEL_ID_CONFIRM,
    publicTitle = NotificationCaptureConstants.PUBLIC_LOCKSCREEN_TITLE,
    publicText = NotificationCaptureConstants.PUBLIC_LOCKSCREEN_TEXT,
    privateTitle = privateTitle,
    privateText = privateText,
    deepLinkUri = buildCaptureDraftDeepLinkUri(draft.draftId, requiresLargeAmountConfirmation),
    timeoutAfterMs = NotificationCaptureTrayConstants.TRAY_RETENTION_MS,
  )
}

fun buildTapToSaveFallbackPayload(
  draft: NotificationCaptureDraft,
  notificationId: Int,
): FallbackPromptPayload = buildFallbackPromptPayload(
  draft = draft,
  notificationId = notificationId,
  privateTitle = NotificationCaptureConstants.FALLBACK_TAP_TO_SAVE_TITLE,
)

fun buildLargeAmountFallbackPayload(
  draft: NotificationCaptureDraft,
  notificationId: Int,
): FallbackPromptPayload = buildFallbackPromptPayload(
  draft = draft,
  notificationId = notificationId,
  privateTitle = NotificationCaptureConstants.FALLBACK_LARGE_AMOUNT_TITLE,
  requiresLargeAmountConfirmation = true,
)

class NotificationCaptureConfirmCoordinator(
  private val stateStore: NotificationCaptureStateStore,
  private val sessionReader: AuthSessionReader,
  private val httpTransport: TransactionConfirmHttpTransport,
  private val presenter: NotificationPromptPresenter,
  private val clock: () -> Long = { System.currentTimeMillis() },
) {
  fun confirmDraft(draftId: String, notificationId: Int? = null): BackgroundConfirmOutcome {
    val resolvedNotificationId = notificationId?.takeIf { it > 0 }
      ?: notificationIdForDraft(draftId)

    val draft = stateStore.findDraft(draftId)
    if (draft == null) {
      presenter.cancelConfirmationPrompt(resolvedNotificationId)
      return BackgroundConfirmOutcome.DraftNotFound(draftId)
    }

    fun isSignedIn(): Boolean = stateStore.readConfig().signedIn
    fun isDraftStillActive(): Boolean = stateStore.findDraft(draftId) != null
    fun cancelPrompt(reason: String): BackgroundConfirmOutcome.Cancelled {
      presenter.cancelConfirmationPrompt(resolvedNotificationId)
      return BackgroundConfirmOutcome.Cancelled(draftId, reason)
    }

    fun cancelIfSuperseded(): BackgroundConfirmOutcome.Cancelled? {
      if (!isSignedIn()) return cancelPrompt("signed_out")
      if (!isDraftStillActive()) return cancelPrompt("draft_dismissed")
      return null
    }

    fun tapToSave(reason: String): BackgroundConfirmOutcome {
      cancelIfSuperseded()?.let { return it }
      presenter.postFallbackPrompt(buildTapToSaveFallbackPayload(draft, resolvedNotificationId))
      return BackgroundConfirmOutcome.TapToSaveFallback(draftId, reason)
    }

    val config = stateStore.readConfig()
    if (!config.signedIn) {
      return cancelPrompt("signed_out")
    }

    val baseUrl = config.apiBaseUrl
    if (baseUrl.isNullOrBlank()) {
      return tapToSave("missing_api_base_url")
    }

    val session = sessionReader.readSession()
    if (session == null || session.accessToken.isBlank()) {
      return tapToSave("missing_session")
    }

    val nowEpochSec = clock() / 1000L
    if (session.expiresAtEpochSeconds <= nowEpochSec) {
      // ADR-0001: never refresh Supabase tokens natively (avoids racing JS session refreshes).
      return tapToSave("expired_jwt")
    }

    val result = httpTransport.postTransaction(
      TransactionConfirmHttpRequest(
        url = "$baseUrl/api/v1/transactions",
        bearerToken = session.accessToken,
        jsonBody = serializeConfirmTransactionRequestBody(draft),
      )
    )

    return when (result) {
      is TransactionConfirmHttpResult.NetworkFailure -> tapToSave("network_failure")
      is TransactionConfirmHttpResult.HttpResponse -> {
        when {
          result.statusCode == 200 || result.statusCode == 201 -> {
            stateStore.removeDraft(draft.draftId)
            if (!isSignedIn()) {
              return cancelPrompt("signed_out")
            }
            presenter.postSavedConfirmation(
              buildSavedConfirmationPayload(draft, resolvedNotificationId)
            )
            BackgroundConfirmOutcome.Saved(draftId)
          }
          result.statusCode == 401 -> tapToSave("unauthorized_401")
          result.statusCode == 422 &&
            extractApiErrorCode(result.body) == ERROR_CODE_LARGE_AMOUNT -> {
            cancelIfSuperseded()?.let { return it }
            // MU01: never auto-set confirm_large_amount: true from a single notification tap.
            presenter.postFallbackPrompt(
              buildLargeAmountFallbackPayload(draft, resolvedNotificationId)
            )
            BackgroundConfirmOutcome.LargeAmountConfirmationRequired(draftId)
          }
          else -> tapToSave("http_error")
        }
      }
    }
  }
}

/** `HttpURLConnection`-based transport for background `POST /api/v1/transactions`. */
class HttpUrlConnectionTransactionTransport : TransactionConfirmHttpTransport {
  override fun postTransaction(
    request: TransactionConfirmHttpRequest,
  ): TransactionConfirmHttpResult {
    var connection: HttpURLConnection? = null
    return try {
      val url = URL(request.url)
      connection = (url.openConnection() as HttpURLConnection).apply {
        requestMethod = "POST"
        connectTimeout = HTTP_TIMEOUT_MS
        readTimeout = HTTP_TIMEOUT_MS
        doOutput = true
        setRequestProperty("Authorization", "Bearer ${request.bearerToken}")
        setRequestProperty("Content-Type", "application/json; charset=utf-8")
        setRequestProperty("Accept", "application/json")
      }
      val payloadBytes = request.jsonBody.toByteArray(StandardCharsets.UTF_8)
      connection.outputStream.use { out ->
        out.write(payloadBytes)
      }
      val statusCode = connection.responseCode
      val stream = if (statusCode in 200..299) connection.inputStream else connection.errorStream
      val body = stream?.use { readBoundedUtf8(it, MAX_RESPONSE_BYTES) } ?: ""
      TransactionConfirmHttpResult.HttpResponse(statusCode = statusCode, body = body)
    } catch (e: IOException) {
      TransactionConfirmHttpResult.NetworkFailure(e.javaClass.simpleName)
    } catch (e: RuntimeException) {
      TransactionConfirmHttpResult.NetworkFailure(e.javaClass.simpleName)
    } finally {
      connection?.disconnect()
    }
  }

  private fun readBoundedUtf8(input: InputStream, maxBytes: Int): String {
    val buffer = ByteArray(4096)
    val output = ByteArrayOutputStream()
    var remaining = maxBytes
    while (remaining > 0) {
      val read = input.read(buffer, 0, minOf(buffer.size, remaining))
      if (read == -1) break
      output.write(buffer, 0, read)
      remaining -= read
    }
    return String(output.toByteArray(), StandardCharsets.UTF_8)
  }
}
