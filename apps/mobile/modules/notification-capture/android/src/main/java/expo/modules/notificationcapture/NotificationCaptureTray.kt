package expo.modules.notificationcapture

import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlin.math.abs

/**
 * 24-hour on-device Capture Draft tray, duplicate suppression, and zero-dependency
 * JSON serialization for Android Notification Capture (#210).
 *
 * Ports `apps/mobile/src/notifications/capture/tray.ts` (#208) with exact parity.
 * Avoids `org.json` so JVM unit tests run cleanly without Robolectric.
 */
object NotificationCaptureTrayConstants {
  const val TRAY_RETENTION_MS = 24L * 60L * 60L * 1000L
  const val TRAY_MAX_ITEMS = 20
  const val DEFAULT_DEDUP_WINDOW_MS = 2L * 60L * 1000L
  const val FINGERPRINT_RETENTION_MULTIPLIER = 2L
  const val VIETNAM_TIMEZONE_ID = "Asia/Ho_Chi_Minh"
}

data class NotificationCaptureDraft(
  val draftId: String,
  val sourceId: String,
  val sourceLabel: String,
  val packageName: String,
  val kind: String = "expense",
  val amount: Long,
  val category: String,
  val categoryLabel: String,
  val note: String,
  /** Local ISO date in Asia/Ho_Chi_Minh ('YYYY-MM-DD'). */
  val date: String,
  /** Local clock time in Asia/Ho_Chi_Minh ('HH:mm'). */
  val time: String,
  val postTime: Long,
  val capturedAtMs: Long,
  val idempotencyKey: String,
)

data class DedupFingerprintEntry(
  val fingerprint: String,
  val postTime: Long,
)

data class NotificationCaptureTrayState(
  val items: List<NotificationCaptureDraft> = emptyList(),
  val recentFingerprints: List<DedupFingerprintEntry> = emptyList(),
)

sealed class NotificationEvaluationResult {
  data class Captured(
    val draft: NotificationCaptureDraft,
    val tray: NotificationCaptureTrayState,
  ) : NotificationEvaluationResult()

  data class Ignored(
    val reason: String,
    val tray: NotificationCaptureTrayState,
  ) : NotificationEvaluationResult()
}

/** Dual 32-bit FNV-1a hash producing a deterministic 16-char lowercase hex string matching `tray.ts`. */
fun notificationCaptureHashHex(input: String): String {
  var h1 = 0x811c9dc5.toInt()
  var h2 = 0x9e3779b9.toInt()
  for (i in input.indices) {
    val code = input[i].code
    h1 = (h1 xor code) * 0x01000193
    h2 = (h2 xor code) * 0x85ebca6b.toInt()
  }
  val part1 = (h1.toLong() and 0xffffffffL).toString(16).padStart(8, '0')
  val part2 = (h2.toLong() and 0xffffffffL).toString(16).padStart(8, '0')
  return "$part1$part2"
}

private fun formatInVietnam(epochMs: Long, pattern: String): String {
  val formatter = SimpleDateFormat(pattern, Locale.US)
  formatter.timeZone = TimeZone.getTimeZone(NotificationCaptureTrayConstants.VIETNAM_TIMEZONE_ID)
  return formatter.format(Date(epochMs))
}

fun pruneNotificationCaptureTray(
  tray: NotificationCaptureTrayState,
  nowMs: Long,
  dedupWindowMs: Long = NotificationCaptureTrayConstants.DEFAULT_DEDUP_WINDOW_MS,
): NotificationCaptureTrayState {
  val items = tray.items
    .filter { item ->
      val ageMs = nowMs - item.capturedAtMs
      ageMs in 0L..NotificationCaptureTrayConstants.TRAY_RETENTION_MS
    }
    .sortedByDescending { it.postTime }
    .take(NotificationCaptureTrayConstants.TRAY_MAX_ITEMS)

  val retentionWindowMs =
    dedupWindowMs * NotificationCaptureTrayConstants.FINGERPRINT_RETENTION_MULTIPLIER
  val recentFingerprints = tray.recentFingerprints.filter { entry ->
    abs(nowMs - entry.postTime) <= retentionWindowMs
  }

  return NotificationCaptureTrayState(items = items, recentFingerprints = recentFingerprints)
}

fun removeNotificationCaptureDraft(
  tray: NotificationCaptureTrayState,
  draftId: String,
): NotificationCaptureTrayState {
  return NotificationCaptureTrayState(
    items = tray.items.filterNot { it.draftId == draftId },
    recentFingerprints = tray.recentFingerprints,
  )
}

fun evaluateNotificationCapture(
  payload: RawAndroidNotification,
  enabledPackages: Set<String>,
  tray: NotificationCaptureTrayState,
  nowMs: Long? = null,
  dedupWindowMs: Long = NotificationCaptureTrayConstants.DEFAULT_DEDUP_WINDOW_MS,
): NotificationEvaluationResult {
  val latestCapturedAt = tray.items.fold(payload.postTime) { max, item ->
    maxOf(max, item.capturedAtMs)
  }
  val effectiveNowMs = nowMs ?: latestCapturedAt
  val prunedTray = pruneNotificationCaptureTray(tray, effectiveNowMs, dedupWindowMs)

  val source = NotificationCaptureParserConstants.getNotificationSourceByPackage(payload.packageName)
    ?: return NotificationEvaluationResult.Ignored(reason = "not_allowlisted", tray = prunedTray)

  if (payload.packageName !in enabledPackages) {
    return NotificationEvaluationResult.Ignored(reason = "source_disabled", tray = prunedTray)
  }

  val parsed = parseExpenseNotification(payload, source)
    ?: return NotificationEvaluationResult.Ignored(reason = "not_expense", tray = prunedTray)

  val rawFingerprint = "${payload.packageName}|${parsed.amount}|${parsed.normalizedText}"
  val fingerprint = notificationCaptureHashHex(rawFingerprint)
  val isDuplicate = tray.recentFingerprints.any { entry ->
    entry.fingerprint == fingerprint && abs(payload.postTime - entry.postTime) <= dedupWindowMs
  }
  if (isDuplicate) {
    return NotificationEvaluationResult.Ignored(reason = "duplicate", tray = prunedTray)
  }

  val idempotencyKey = "notif-${source.id}-${notificationCaptureHashHex("$rawFingerprint|${payload.postTime}")}"
  val draft = NotificationCaptureDraft(
    draftId = idempotencyKey,
    sourceId = source.id,
    sourceLabel = source.displayName,
    packageName = payload.packageName,
    kind = "expense",
    amount = parsed.amount,
    category = parsed.category,
    categoryLabel = parsed.categoryLabel,
    note = parsed.note,
    date = formatInVietnam(payload.postTime, "yyyy-MM-dd"),
    time = formatInVietnam(payload.postTime, "HH:mm"),
    postTime = payload.postTime,
    capturedAtMs = effectiveNowMs,
    idempotencyKey = idempotencyKey,
  )

  val nextTray = pruneNotificationCaptureTray(
    NotificationCaptureTrayState(
      items = listOf(draft) + prunedTray.items,
      recentFingerprints = prunedTray.recentFingerprints +
        DedupFingerprintEntry(fingerprint = fingerprint, postTime = payload.postTime),
    ),
    nowMs = effectiveNowMs,
    dedupWindowMs = dedupWindowMs,
  )

  return NotificationEvaluationResult.Captured(draft = draft, tray = nextTray)
}

// --- Zero-dependency JSON codec (safe on JVM unit tests without Robolectric) ---

internal fun StringBuilder.appendJsonString(value: String): StringBuilder {
  append('"')
  for (ch in value) {
    when (ch) {
      '"' -> append("\\\"")
      '\\' -> append("\\\\")
      '\b' -> append("\\b")
      '\u000C' -> append("\\f")
      '\n' -> append("\\n")
      '\r' -> append("\\r")
      '\t' -> append("\\t")
      else -> {
        if (ch.code < 0x20) {
          append("\\u")
          append(ch.code.toString(16).padStart(4, '0'))
        } else {
          append(ch)
        }
      }
    }
  }
  append('"')
  return this
}

fun serializeDrafts(drafts: List<NotificationCaptureDraft>): String {
  val sb = StringBuilder()
  sb.append('[')
  drafts.forEachIndexed { index, draft ->
    if (index > 0) sb.append(',')
    sb.append('{')
    sb.append("\"draftId\":").appendJsonString(draft.draftId).append(',')
    sb.append("\"sourceId\":").appendJsonString(draft.sourceId).append(',')
    sb.append("\"sourceLabel\":").appendJsonString(draft.sourceLabel).append(',')
    sb.append("\"packageName\":").appendJsonString(draft.packageName).append(',')
    sb.append("\"kind\":").appendJsonString(draft.kind).append(',')
    sb.append("\"amount\":").append(draft.amount).append(',')
    sb.append("\"category\":").appendJsonString(draft.category).append(',')
    sb.append("\"categoryLabel\":").appendJsonString(draft.categoryLabel).append(',')
    sb.append("\"note\":").appendJsonString(draft.note).append(',')
    sb.append("\"date\":").appendJsonString(draft.date).append(',')
    sb.append("\"time\":").appendJsonString(draft.time).append(',')
    sb.append("\"postTime\":").append(draft.postTime).append(',')
    sb.append("\"capturedAtMs\":").append(draft.capturedAtMs).append(',')
    sb.append("\"idempotencyKey\":").appendJsonString(draft.idempotencyKey)
    sb.append('}')
  }
  sb.append(']')
  return sb.toString()
}

fun serializeFingerprints(entries: List<DedupFingerprintEntry>): String {
  val sb = StringBuilder()
  sb.append('[')
  entries.forEachIndexed { index, entry ->
    if (index > 0) sb.append(',')
    sb.append('{')
    sb.append("\"fingerprint\":").appendJsonString(entry.fingerprint).append(',')
    sb.append("\"postTime\":").append(entry.postTime)
    sb.append('}')
  }
  sb.append(']')
  return sb.toString()
}

private class SimpleJsonReader(private val input: String) {
  private var pos = 0

  private fun skipWhitespace() {
    while (pos < input.length && input[pos].isWhitespace()) {
      pos += 1
    }
  }

  private fun peek(): Char? {
    skipWhitespace()
    return if (pos < input.length) input[pos] else null
  }

  private fun expect(ch: Char) {
    skipWhitespace()
    if (pos >= input.length || input[pos] != ch) {
      throw IllegalArgumentException("Expected '$ch' at index $pos")
    }
    pos += 1
  }

  fun readArrayOfObjects(): List<Map<String, Any?>> {
    val result = mutableListOf<Map<String, Any?>>()
    expect('[')
    if (peek() == ']') {
      pos += 1
      return result
    }
    while (true) {
      result.add(readObject())
      val next = peek()
      if (next == ',') {
        pos += 1
      } else if (next == ']') {
        pos += 1
        return result
      } else {
        throw IllegalArgumentException("Expected ',' or ']' at index $pos")
      }
    }
  }

  private fun readObject(): Map<String, Any?> {
    val map = mutableMapOf<String, Any?>()
    expect('{')
    if (peek() == '}') {
      pos += 1
      return map
    }
    while (true) {
      val key = readString()
      expect(':')
      map[key] = readValue()
      val next = peek()
      if (next == ',') {
        pos += 1
      } else if (next == '}') {
        pos += 1
        return map
      } else {
        throw IllegalArgumentException("Expected ',' or '}' at index $pos")
      }
    }
  }

  private fun readValue(): Any? {
    val ch = peek() ?: throw IllegalArgumentException("Unexpected end of JSON")
    return when {
      ch == '"' -> readString()
      ch == '-' || ch.isDigit() -> readLong()
      input.startsWith("null", pos) -> {
        pos += 4
        null
      }
      input.startsWith("true", pos) -> {
        pos += 4
        true
      }
      input.startsWith("false", pos) -> {
        pos += 5
        false
      }
      else -> throw IllegalArgumentException("Unsupported JSON token at index $pos")
    }
  }

  private fun readString(): String {
    expect('"')
    val sb = StringBuilder()
    while (pos < input.length) {
      val ch = input[pos]
      pos += 1
      if (ch == '"') {
        return sb.toString()
      }
      if (ch == '\\') {
        if (pos >= input.length) throw IllegalArgumentException("Unterminated escape")
        val esc = input[pos]
        pos += 1
        when (esc) {
          '"' -> sb.append('"')
          '\\' -> sb.append('\\')
          '/' -> sb.append('/')
          'b' -> sb.append('\b')
          'f' -> sb.append('\u000C')
          'n' -> sb.append('\n')
          'r' -> sb.append('\r')
          't' -> sb.append('\t')
          'u' -> {
            if (pos + 4 > input.length) throw IllegalArgumentException("Invalid unicode escape")
            val hex = input.substring(pos, pos + 4)
            pos += 4
            sb.append(hex.toInt(16).toChar())
          }
          else -> throw IllegalArgumentException("Invalid escape '\\$esc'")
        }
      } else {
        sb.append(ch)
      }
    }
    throw IllegalArgumentException("Unterminated string")
  }

  private fun readLong(): Long {
    skipWhitespace()
    val start = pos
    if (pos < input.length && input[pos] == '-') pos += 1
    while (pos < input.length && input[pos].isDigit()) pos += 1
    if (start == pos) throw IllegalArgumentException("Expected number at index $pos")
    return input.substring(start, pos).toLong()
  }

  fun ensureEnd() {
    skipWhitespace()
    if (pos != input.length) {
      throw IllegalArgumentException("Trailing content at index $pos")
    }
  }
}

fun deserializeDrafts(rawJson: String?): List<NotificationCaptureDraft> {
  if (rawJson.isNullOrBlank()) return emptyList()
  return try {
    val reader = SimpleJsonReader(rawJson)
    val objects = reader.readArrayOfObjects()
    reader.ensureEnd()
    objects.mapNotNull { obj ->
      val draftId = obj["draftId"] as? String ?: return@mapNotNull null
      val sourceId = obj["sourceId"] as? String ?: return@mapNotNull null
      val sourceLabel = obj["sourceLabel"] as? String ?: return@mapNotNull null
      val packageName = obj["packageName"] as? String ?: return@mapNotNull null
      val kind = obj["kind"] as? String ?: "expense"
      val amount = obj["amount"] as? Long ?: return@mapNotNull null
      val category = obj["category"] as? String ?: return@mapNotNull null
      val categoryLabel = obj["categoryLabel"] as? String ?: return@mapNotNull null
      val note = obj["note"] as? String ?: return@mapNotNull null
      val date = obj["date"] as? String ?: return@mapNotNull null
      val time = obj["time"] as? String ?: return@mapNotNull null
      val postTime = obj["postTime"] as? Long ?: return@mapNotNull null
      val capturedAtMs = obj["capturedAtMs"] as? Long ?: postTime
      val idempotencyKey = obj["idempotencyKey"] as? String ?: draftId
      NotificationCaptureDraft(
        draftId = draftId,
        sourceId = sourceId,
        sourceLabel = sourceLabel,
        packageName = packageName,
        kind = kind,
        amount = amount,
        category = category,
        categoryLabel = categoryLabel,
        note = note,
        date = date,
        time = time,
        postTime = postTime,
        capturedAtMs = capturedAtMs,
        idempotencyKey = idempotencyKey,
      )
    }
  } catch (_: RuntimeException) {
    emptyList()
  }
}

fun deserializeFingerprints(rawJson: String?): List<DedupFingerprintEntry> {
  if (rawJson.isNullOrBlank()) return emptyList()
  return try {
    val reader = SimpleJsonReader(rawJson)
    val objects = reader.readArrayOfObjects()
    reader.ensureEnd()
    objects.mapNotNull { obj ->
      val fingerprint = obj["fingerprint"] as? String ?: return@mapNotNull null
      val postTime = obj["postTime"] as? Long ?: return@mapNotNull null
      DedupFingerprintEntry(fingerprint = fingerprint, postTime = postTime)
    }
  } catch (_: RuntimeException) {
    emptyList()
  }
}
