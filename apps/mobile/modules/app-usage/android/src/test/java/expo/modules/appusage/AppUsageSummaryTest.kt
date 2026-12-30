package expo.modules.appusage

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class AppUsageSummaryTest {
  private val minute = 60_000L
  private val hour = 60 * minute

  /** 2026-12-20 00:00 in Vietnam. */
  private val midnight = 1_797_699_600_000L

  private fun open(name: String, atMs: Long) = ForegroundEvent(name, midnight + atMs, true)
  private fun leave(name: String, atMs: Long) = ForegroundEvent(name, midnight + atMs, false)
  private fun summarize(vararg events: ForegroundEvent, endMs: Long = 24 * hour) =
    summarizeUsage(events.toList(), midnight + endMs) { KNOWN_APPS[it] ?: if (it == "game") AppGroup.GAME else null }

  @Test
  fun countsTimeAndVisitsPerGroupAndDropsOtherApps() {
    val result = summarize(
      open("com.shopee.vn", 10 * hour),
      open("com.shopee.vn", 10 * hour + 5 * minute),
      leave("com.shopee.vn", 10 * hour + 20 * minute),
      open("com.private.chat", 11 * hour),
      leave("com.private.chat", 12 * hour),
      open("com.lazada.android", 13 * hour),
      leave("com.lazada.android", 13 * hour + 30 * minute),
    )
    assertEquals(
      listOf(GroupUsage(AppGroup.SHOPPING, listOf("com.lazada.android", "com.shopee.vn"), 50, 0, 2)),
      result,
    )
  }

  @Test
  fun aLateEventOfThePreviousAppDoesNotEndTheNewSession() {
    val result = summarize(
      open("com.shopee.vn", hour * 9),
      open("game", hour * 10),
      leave("com.shopee.vn", hour * 10 + 1),
      leave("game", hour * 11),
    )
    assertEquals(60, result.single { it.group == AppGroup.GAME }.minutes)
    assertEquals(60, result.single { it.group == AppGroup.SHOPPING }.minutes)
  }

  @Test
  fun capsASessionWithoutAnEnd() {
    assertEquals(240, summarize(open("game", 8 * hour), endMs = 20 * hour).single().minutes)
  }

  @Test
  fun countsOnlyTheNightPartOfASession() {
    assertEquals(60 * minute, nightOverlapMs(midnight + 21 * hour, midnight + 23 * hour))
    assertEquals(2 * hour, nightOverlapMs(midnight + 3 * hour, midnight + 6 * hour))
    assertEquals(0L, nightOverlapMs(midnight + 9 * hour, midnight + 12 * hour))
  }

  @Test
  fun nothingUsedGivesAnEmptySummary() {
    assertTrue(summarize().isEmpty())
  }
}
