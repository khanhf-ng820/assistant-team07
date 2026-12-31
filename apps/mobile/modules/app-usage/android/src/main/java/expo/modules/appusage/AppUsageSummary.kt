package expo.modules.appusage

/**
 * Pure-JVM summary of app usage for the AI spending manager (#222).
 *
 * Only the time spent in each [AppGroup] leaves this module. App names, and apps outside the
 * groups, never reach JavaScript or the server.
 */
enum class AppGroup(val id: String) {
  GAME("game"),
  SHOPPING("shopping"),
  FOOD_DELIVERY("food_delivery"),
  RIDE_HAILING("ride_hailing"),
  VIDEO("video"),
  WALLET("wallet"),
}

val KNOWN_APPS: Map<String, AppGroup> = mapOf(
  "com.shopee.vn" to AppGroup.SHOPPING,
  "com.lazada.android" to AppGroup.SHOPPING,
  "vn.tiki.app.tikiandroid" to AppGroup.SHOPPING,
  "com.deliverynow" to AppGroup.FOOD_DELIVERY,
  "com.grabtaxi.passenger" to AppGroup.RIDE_HAILING,
  "xyz.be.customer" to AppGroup.RIDE_HAILING,
  "com.gsm.customer" to AppGroup.RIDE_HAILING,
  "com.ss.android.ugc.trill" to AppGroup.VIDEO,
  "com.zhiliaoapp.musically" to AppGroup.VIDEO,
  "com.google.android.youtube" to AppGroup.VIDEO,
  "com.netflix.mediaclient" to AppGroup.VIDEO,
  "com.mservice.momotransfer" to AppGroup.WALLET,
  "vn.com.vng.zalopay" to AppGroup.WALLET,
  "com.VCB" to AppGroup.WALLET,
  "vn.com.techcombank.bb.app" to AppGroup.WALLET,
  "com.mbmobile" to AppGroup.WALLET,
  "com.vnpay.bidv" to AppGroup.WALLET,
  "com.vnpay.vpbankonline" to AppGroup.WALLET,
  "mobile.acb.com.vn" to AppGroup.WALLET,
)

data class ForegroundEvent(val packageName: String, val timeMs: Long, val isResumed: Boolean)

data class GroupUsage(
  val group: AppGroup,
  val minutes: Int,
  val nightMinutes: Int,
)

private const val HOUR_MS = 3_600_000L
private const val DAY_MS = 24 * HOUR_MS
private const val VIETNAM_OFFSET_MS = 7 * HOUR_MS
private const val NIGHT_START_MS = 22 * HOUR_MS
private const val NIGHT_LENGTH_MS = 7 * HOUR_MS

/** Phones sometimes miss the event that ends a session; one is never counted for longer than this. */
private const val MAX_SESSION_MS = 4 * HOUR_MS

/** The part of a session between 22:00 and 05:00 in Vietnam. */
fun nightOverlapMs(startMs: Long, endMs: Long): Long {
  val start = startMs + VIETNAM_OFFSET_MS
  val end = endMs + VIETNAM_OFFSET_MS
  var total = 0L
  // The night of the day before can still be running when the session starts.
  var day = Math.floorDiv(start, DAY_MS) - 1
  while (day * DAY_MS + NIGHT_START_MS < end) {
    val nightStart = day * DAY_MS + NIGHT_START_MS
    total += (minOf(end, nightStart + NIGHT_LENGTH_MS) - maxOf(start, nightStart)).coerceAtLeast(0L)
    day += 1
  }
  return total
}

fun summarizeUsage(
  events: List<ForegroundEvent>,
  endMs: Long,
  groupOf: (String) -> AppGroup?,
): List<GroupUsage> {
  class Totals(var ms: Long = 0L, var nightMs: Long = 0L)

  val byGroup = linkedMapOf<AppGroup, Totals>()
  var openPackage: String? = null
  var openedAt = 0L

  fun close(atMs: Long) {
    val name = openPackage ?: return
    openPackage = null
    val group = groupOf(name) ?: return
    val sessionEnd = minOf(atMs, openedAt + MAX_SESSION_MS)
    val totals = byGroup.getOrPut(group) { Totals() }
    totals.ms += (sessionEnd - openedAt).coerceAtLeast(0L)
    totals.nightMs += nightOverlapMs(openedAt, sessionEnd)
  }

  for (event in events.sortedBy { it.timeMs }) {
    if (event.isResumed) {
      close(event.timeMs)
      openPackage = event.packageName
      openedAt = event.timeMs
    } else if (event.packageName == openPackage) {
      close(event.timeMs)
    }
  }
  close(endMs)

  return byGroup.map { (group, totals) ->
    GroupUsage(
      group = group,
      minutes = (totals.ms / 60_000L).toInt(),
      nightMinutes = (totals.nightMs / 60_000L).toInt(),
    )
  }
}
