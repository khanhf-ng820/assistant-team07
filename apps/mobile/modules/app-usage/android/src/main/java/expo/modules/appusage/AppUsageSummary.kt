package expo.modules.appusage

/**
 * Pure-JVM summary of app usage for the AI spending manager (#222).
 *
 * Only apps that belong to one of [AppGroup] are counted. Everything else is dropped here and
 * never reaches JavaScript or the server.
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
  val packages: List<String>,
  val minutes: Int,
  val nightMinutes: Int,
  val opens: Int,
)

private const val HOUR_MS = 3_600_000L
private const val DAY_MS = 24 * HOUR_MS
private const val VIETNAM_OFFSET_MS = 7 * HOUR_MS
private const val NIGHT_START_MS = 22 * HOUR_MS
private const val NIGHT_LENGTH_MS = 7 * HOUR_MS

/** Phones sometimes miss the event that ends a session; one is never counted for longer than this. */
private const val MAX_SESSION_MS = 4 * HOUR_MS
private const val MAX_APPS_PER_GROUP = 5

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
  class Totals(var ms: Long = 0L, var nightMs: Long = 0L, var opens: Int = 0)

  val byPackage = linkedMapOf<String, Totals>()
  var openPackage: String? = null
  var openedAt = 0L
  var lastPackage: String? = null

  fun close(atMs: Long) {
    val name = openPackage ?: return
    val sessionEnd = minOf(atMs, openedAt + MAX_SESSION_MS)
    val totals = byPackage.getOrPut(name) { Totals() }
    totals.ms += (sessionEnd - openedAt).coerceAtLeast(0L)
    totals.nightMs += nightOverlapMs(openedAt, sessionEnd)
    openPackage = null
  }

  for (event in events.sortedBy { it.timeMs }) {
    if (event.isResumed) {
      close(event.timeMs)
      openPackage = event.packageName
      openedAt = event.timeMs
      // Moving between two screens of one app is not a new visit.
      if (event.packageName != lastPackage) {
        byPackage.getOrPut(event.packageName) { Totals() }.opens += 1
      }
      lastPackage = event.packageName
    } else if (event.packageName == openPackage) {
      close(event.timeMs)
    }
  }
  close(endMs)

  return byPackage.entries
    .mapNotNull { (name, totals) -> groupOf(name)?.let { Triple(it, name, totals) } }
    .groupBy { it.first }
    .map { (group, items) ->
      GroupUsage(
        group = group,
        packages = items.sortedByDescending { it.third.ms }.take(MAX_APPS_PER_GROUP).map { it.second },
        minutes = (items.sumOf { it.third.ms } / 60_000L).toInt(),
        nightMinutes = (items.sumOf { it.third.nightMs } / 60_000L).toInt(),
        opens = items.sumOf { it.third.opens },
      )
    }
}
