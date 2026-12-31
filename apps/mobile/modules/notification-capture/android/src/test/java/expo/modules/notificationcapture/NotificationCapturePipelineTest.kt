package expo.modules.notificationcapture

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private class PipelineInMemoryKeyValueStore : KeyValueStore {
  private val strings = mutableMapOf<String, String?>()
  private val booleans = mutableMapOf<String, Boolean>()
  private val stringSets = mutableMapOf<String, Set<String>>()

  override fun getString(key: String): String? = strings[key]

  override fun putString(key: String, value: String?) {
    if (value == null) {
      strings.remove(key)
    } else {
      strings[key] = value
    }
  }

  override fun getBoolean(key: String, defaultValue: Boolean): Boolean =
    booleans[key] ?: defaultValue

  override fun putBoolean(key: String, value: Boolean) {
    booleans[key] = value
  }

  override fun getStringSet(key: String): Set<String> = stringSets[key]?.toSet() ?: emptySet()

  override fun putStringSet(key: String, value: Set<String>) {
    stringSets[key] = value.toSet()
  }

  override fun edit(block: KeyValueEditor.() -> Unit) {
    val stagedStrings = mutableMapOf<String, String?>()
    val stagedBooleans = mutableMapOf<String, Boolean>()
    val stagedStringSets = mutableMapOf<String, Set<String>>()

    object : KeyValueEditor {
      override fun putString(key: String, value: String?) {
        stagedStrings[key] = value
      }

      override fun putBoolean(key: String, value: Boolean) {
        stagedBooleans[key] = value
      }

      override fun putStringSet(key: String, value: Set<String>) {
        stagedStringSets[key] = value.toSet()
      }
    }.block()

    stagedStrings.forEach { (key, value) -> putString(key, value) }
    stagedBooleans.forEach { (key, value) -> putBoolean(key, value) }
    stagedStringSets.forEach { (key, value) -> putStringSet(key, value) }
  }

  override fun clear() {
    strings.clear()
    booleans.clear()
    stringSets.clear()
  }
}

private class FakeNotificationPromptPresenter : NotificationPromptPresenter {
  val posted: MutableList<ConfirmationPromptPayload> = mutableListOf()
  val saved: MutableList<SavedConfirmationPayload> = mutableListOf()
  val fallbacks: MutableList<FallbackPromptPayload> = mutableListOf()
  val cancelled: MutableList<Int> = mutableListOf()
  var cancelAllCalls: Int = 0

  override fun postConfirmationPrompt(payload: ConfirmationPromptPayload): Boolean {
    posted.add(payload)
    return true
  }

  override fun postSavedConfirmation(payload: SavedConfirmationPayload): Boolean {
    saved.add(payload)
    return true
  }

  override fun postFallbackPrompt(payload: FallbackPromptPayload): Boolean {
    fallbacks.add(payload)
    return true
  }

  override fun cancelConfirmationPrompt(notificationId: Int) {
    cancelled.add(notificationId)
  }

  override fun cancelAllConfirmationPrompts() {
    cancelAllCalls += 1
  }
}

class NotificationCapturePipelineTest {
  private val basePostTime = 1_798_511_400_000L // 2026-12-29T02:30:00Z -> 2026-12-29 09:30 Asia/Ho_Chi_Minh

  private fun createActiveStore(
    enabledPackages: Set<String> = NotificationCaptureConstants.V1_ALLOWED_PACKAGES,
    enabled: Boolean = true,
    signedIn: Boolean = true,
  ): Pair<PipelineInMemoryKeyValueStore, NotificationCaptureStateStore> {
    val backing = PipelineInMemoryKeyValueStore()
    val stateStore = NotificationCaptureStateStore(backing)
    stateStore.syncConfig(
      NotificationCaptureBridgeConfig(
        enabled = enabled,
        signedIn = signedIn,
        enabledPackages = enabledPackages,
        apiBaseUrl = "https://api.carenta.example",
      )
    )
    return backing to stateStore
  }

  @Test
  fun hashHex_matchesTypeScriptDualFnv1aOutput() {
    assertEquals("4f9f2cabf05f6a47", notificationCaptureHashHex("hello"))
  }

  @Test
  fun formatIntegerVnd_usesDotSeparatorsAndDongSuffix() {
    assertEquals("45.000đ", formatIntegerVnd(45_000L))
    assertEquals("1.250.000đ", formatIntegerVnd(1_250_000L))
    assertEquals("500đ", formatIntegerVnd(500L))
  }

  @Test
  fun allSevenV1Sources_parseQualifyingExpensesIntoDraftsAndPostPrompts() {
    val samples = listOf(
      Triple(
        RawAndroidNotification(
          packageName = "com.mservice.momotransfer",
          title = "MoMo",
          text = "Bạn đã thanh toán 45.000đ tại Highlands Coffee. Số dư ví: 250.000đ",
          postTime = basePostTime,
        ),
        45_000L,
        "food",
      ),
      Triple(
        RawAndroidNotification(
          packageName = "com.VCB",
          title = "Vietcombank",
          text = "SD TK 1234 -120.000 VND luc 09:30. ND: Thanh toan GrabBike",
          postTime = basePostTime + 1_000L,
        ),
        120_000L,
        "transport",
      ),
      Triple(
        RawAndroidNotification(
          packageName = "vn.com.techcombank.bb.app",
          title = "Techcombank",
          text = "GD: - 350.000 VND tai Shopee. So du: 1.500.000 VND",
          postTime = basePostTime + 2_000L,
        ),
        350_000L,
        "shopping",
      ),
      Triple(
        RawAndroidNotification(
          packageName = "com.mbmobile",
          title = "MB Bank",
          text = "TK 9999 -200.000 VND. Noi dung: Tien dien EVN",
          postTime = basePostTime + 3_000L,
        ),
        200_000L,
        "bills",
      ),
      Triple(
        RawAndroidNotification(
          packageName = "com.vnpay.bidv",
          title = "BIDV",
          text = "Tai khoan -180.000 VND. ND: Mua sach Fahasa",
          postTime = basePostTime + 4_000L,
        ),
        180_000L,
        "education",
      ),
      Triple(
        RawAndroidNotification(
          packageName = "com.vnpay.vpbankonline",
          title = "VPBank NEO",
          text = "Giao dich -95.000 VND tai CGV Cinema. SD: 900.000 VND",
          postTime = basePostTime + 5_000L,
        ),
        95_000L,
        "entertainment",
      ),
      Triple(
        RawAndroidNotification(
          packageName = "mobile.acb.com.vn",
          title = "ACB ONE",
          text = "TK bi tru 60.000 VND. ND: Chuyen tien Nguyen Van A",
          postTime = basePostTime + 6_000L,
        ),
        60_000L,
        "other",
      ),
    )

    val (_, stateStore) = createActiveStore()
    val presenter = FakeNotificationPromptPresenter()
    val pipeline = NotificationCapturePipeline(stateStore, presenter) { basePostTime + 10_000L }

    for ((raw, expectedAmount, expectedCategory) in samples) {
      val result = pipeline.handlePostedNotification(raw)
      assertTrue("Expected Captured for ${raw.packageName}", result is NotificationEvaluationResult.Captured)
      val captured = result as NotificationEvaluationResult.Captured
      assertEquals(expectedAmount, captured.draft.amount)
      assertEquals(expectedCategory, captured.draft.category)
      assertEquals("2026-12-29", captured.draft.date)
      assertEquals("09:30", captured.draft.time)
      assertTrue(captured.draft.idempotencyKey.startsWith("notif-${captured.draft.sourceId}-"))
    }

    assertEquals(7, presenter.posted.size)
    assertEquals(7, stateStore.readTray(nowMs = basePostTime + 10_000L).items.size)
  }

  @Test
  fun privatePromptPayload_redactsLockScreenAndExposesUnlockedDetailsAndActions() {
    val (_, stateStore) = createActiveStore()
    val presenter = FakeNotificationPromptPresenter()
    val pipeline = NotificationCapturePipeline(stateStore, presenter) { basePostTime }

    val result = pipeline.handlePostedNotification(
      RawAndroidNotification(
        packageName = "com.mservice.momotransfer",
        title = "MoMo",
        text = "Bạn đã thanh toán 45.000đ tại Highlands Coffee. Số dư ví: 250.000đ",
        postTime = basePostTime,
      )
    )

    val captured = result as NotificationEvaluationResult.Captured
    assertEquals(1, presenter.posted.size)
    val payload = presenter.posted.first()

    // Lock-screen public content must never leak amount, source, merchant, or category.
    assertEquals("CARENTA · Có chi tiêu mới cần xác nhận", payload.publicTitle)
    assertFalse(payload.publicTitle.contains("45.000"))
    assertFalse(payload.publicTitle.contains("Highlands"))
    assertFalse(payload.publicTitle.contains("MoMo"))
    assertFalse(payload.publicText.contains("45.000"))
    assertFalse(payload.publicText.contains("Highlands"))

    // Unlocked content displays formatted VND, source label, category label, and note.
    assertEquals("45.000đ · MoMo", payload.privateTitle)
    assertTrue(payload.privateText.contains("Ăn uống"))
    assertTrue(payload.privateText.contains("Highlands Coffee"))
    assertEquals("Xác nhận", payload.confirmActionLabel)
    assertEquals("Bỏ qua", payload.dismissActionLabel)
    assertTrue(payload.deepLinkUri.startsWith("carenta://capture/confirm?draftId="))
    assertTrue(payload.deepLinkUri.contains(captured.draft.draftId))
    assertTrue(payload.notificationId > 0)
  }

  @Test
  fun unusuallyLargePayment_warnsOnlyInPrivateContentAndUntilTheThresholdIsCleared() {
    val (_, stateStore) = createActiveStore()
    val presenter = FakeNotificationPromptPresenter()
    val pipeline = NotificationCapturePipeline(stateStore, presenter) { basePostTime }
    fun pay(amount: String, minutesLater: Int): ConfirmationPromptPayload {
      pipeline.handlePostedNotification(
        RawAndroidNotification(
          packageName = "com.mservice.momotransfer",
          title = "MoMo",
          text = "Bạn đã thanh toán $amount tại Highlands Coffee. Số dư ví: 250.000đ",
          postTime = basePostTime + minutesLater * 60_000L,
        )
      )
      return presenter.posted.last()
    }

    stateStore.setLargeAmountThreshold(300_000L)
    assertEquals("299.000đ · MoMo", pay("299.000đ", 0).privateTitle)

    val large = pay("300.000đ", 1)
    assertEquals("Khoản chi lớn: 300.000đ · MoMo", large.privateTitle)
    assertTrue(large.privateText.endsWith(NotificationCaptureConstants.LARGE_AMOUNT_TEXT))
    assertEquals("CARENTA · Có chi tiêu mới cần xác nhận", large.publicTitle)
    assertFalse(large.publicText.contains("300.000"))

    stateStore.setLargeAmountThreshold(0L)
    assertEquals("900.000đ · MoMo", pay("900.000đ", 2).privateTitle)

    stateStore.setLargeAmountThreshold(300_000L)
    stateStore.clearState()
    assertFalse(stateStore.isUnusuallyLarge(900_000L))
  }

  @Test
  fun negativeControls_ignoreNonAllowlistedDisabledSignedOutOtpPromoLoginAndIncome() {
    val nonExpenseSamples = listOf(
      RawAndroidNotification("com.mservice.momotransfer", "MoMo", "Mã OTP xác thực giao dịch 45.000đ là 123456", postTime = basePostTime),
      RawAndroidNotification("com.VCB", "Vietcombank", "Ưu đãi voucher giảm ngay 50.000đ khi thanh toán", postTime = basePostTime),
      RawAndroidNotification("com.mbmobile", "MB Bank", "Cảnh báo đăng nhập thiết bị mới. Giao dịch -10.000đ", postTime = basePostTime),
      RawAndroidNotification("com.VCB", "Vietcombank", "TK 1234 +150.000 VND luc 09:30. ND: Chuyen tien", postTime = basePostTime),
      RawAndroidNotification("com.mservice.momotransfer", "MoMo", "Bạn vừa nhận được 50.000đ từ Nguyễn Văn A", postTime = basePostTime),
      RawAndroidNotification("com.whatsapp", "WhatsApp", "Bạn đã thanh toán 45.000đ tại Highlands Coffee", postTime = basePostTime),
    )

    val (_, stateStore) = createActiveStore(
      enabledPackages = setOf("com.mservice.momotransfer", "com.VCB", "com.mbmobile"),
    )
    val presenter = FakeNotificationPromptPresenter()
    val pipeline = NotificationCapturePipeline(stateStore, presenter) { basePostTime }

    for (raw in nonExpenseSamples) {
      val result = pipeline.handlePostedNotification(raw)
      assertTrue("Expected Ignored for ${raw.text}", result is NotificationEvaluationResult.Ignored)
    }

    // Disabled allowlisted package
    val disabledResult = pipeline.handlePostedNotification(
      RawAndroidNotification("mobile.acb.com.vn", "ACB", "TK -60.000 VND tai Circle K", postTime = basePostTime)
    )
    assertEquals("source_disabled", (disabledResult as NotificationEvaluationResult.Ignored).reason)

    // Signed-out state
    val (_, signedOutStore) = createActiveStore(signedIn = false)
    val signedOutPresenter = FakeNotificationPromptPresenter()
    val signedOutPipeline = NotificationCapturePipeline(signedOutStore, signedOutPresenter) { basePostTime }
    val signedOutResult = signedOutPipeline.handlePostedNotification(
      RawAndroidNotification("com.mservice.momotransfer", "MoMo", "Bạn đã thanh toán 45.000đ tại Highlands Coffee", postTime = basePostTime)
    )
    assertEquals("capture_inactive", (signedOutResult as NotificationEvaluationResult.Ignored).reason)

    assertTrue(presenter.posted.isEmpty())
    assertTrue(signedOutPresenter.posted.isEmpty())
    assertTrue(stateStore.readTray(nowMs = basePostTime).items.isEmpty())
  }

  @Test
  fun dedup_suppressesRepostWithinWindowAndAllowsAfterWindow() {
    val (_, stateStore) = createActiveStore()
    val presenter = FakeNotificationPromptPresenter()
    var now = basePostTime
    val pipeline = NotificationCapturePipeline(stateStore, presenter) { now }

    val first = pipeline.handlePostedNotification(
      RawAndroidNotification(
        packageName = "com.mservice.momotransfer",
        title = "MoMo",
        text = "Bạn đã thanh toán 45.000đ tại Highlands Coffee",
        postTime = basePostTime,
      )
    )
    assertTrue(first is NotificationEvaluationResult.Captured)

    now = basePostTime + 60_000L
    val duplicate = pipeline.handlePostedNotification(
      RawAndroidNotification(
        packageName = "com.mservice.momotransfer",
        title = "MoMo",
        text = "Bạn đã thanh toán 45.000đ tại Highlands Coffee",
        postTime = basePostTime + 60_000L,
      )
    )
    assertEquals("duplicate", (duplicate as NotificationEvaluationResult.Ignored).reason)
    assertEquals(1, presenter.posted.size)

    now = basePostTime + 3 * 60_000L
    val later = pipeline.handlePostedNotification(
      RawAndroidNotification(
        packageName = "com.mservice.momotransfer",
        title = "MoMo",
        text = "Bạn đã thanh toán 45.000đ tại Highlands Coffee",
        postTime = basePostTime + 3 * 60_000L,
      )
    )
    assertTrue(later is NotificationEvaluationResult.Captured)
    assertEquals(2, presenter.posted.size)
  }

  @Test
  fun dismissAction_cancelsNotificationRemovesDraftAndPreservesDedupFingerprint() {
    val (_, stateStore) = createActiveStore()
    val presenter = FakeNotificationPromptPresenter()
    val pipeline = NotificationCapturePipeline(stateStore, presenter) { basePostTime }

    val captured = pipeline.handlePostedNotification(
      RawAndroidNotification(
        packageName = "com.mservice.momotransfer",
        title = "MoMo",
        text = "Bạn đã thanh toán 45.000đ tại Highlands Coffee",
        postTime = basePostTime,
      )
    ) as NotificationEvaluationResult.Captured

    val draftId = captured.draft.draftId
    val notificationId = presenter.posted.first().notificationId

    val removed = pipeline.handleDismissAction(draftId = draftId, notificationId = notificationId)
    assertTrue(removed)
    assertEquals(listOf(notificationId), presenter.cancelled)
    assertTrue(stateStore.readTray(nowMs = basePostTime).items.isEmpty())

    // Immediate repost within dedup window must still be suppressed.
    val repost = pipeline.handlePostedNotification(
      RawAndroidNotification(
        packageName = "com.mservice.momotransfer",
        title = "MoMo",
        text = "Bạn đã thanh toán 45.000đ tại Highlands Coffee",
        postTime = basePostTime + 30_000L,
      )
    )
    assertEquals("duplicate", (repost as NotificationEvaluationResult.Ignored).reason)
    assertEquals(1, presenter.posted.size)

    // Missing/stale draftId fails gracefully without throwing.
    assertFalse(pipeline.handleDismissAction(draftId = "notif-momo-missing", notificationId = null))
    assertFalse(pipeline.handleDismissAction(draftId = null, notificationId = null))
  }

  @Test
  fun traySerialization_roundTripsUnicodeAndSpecialCharactersAndHandlesMalformedInput() {
    val draft = NotificationCaptureDraft(
      draftId = "notif-momo-1234567890abcdef",
      sourceId = "momo",
      sourceLabel = "MoMo",
      packageName = "com.mservice.momotransfer",
      amount = 45_000L,
      category = "food",
      categoryLabel = "Ăn uống",
      note = "Quán \"Cơm tấm\"\nĐường số 1\\2",
      date = "2026-12-29",
      time = "09:30",
      postTime = basePostTime,
      capturedAtMs = basePostTime,
      idempotencyKey = "notif-momo-1234567890abcdef",
    )

    val json = serializeDrafts(listOf(draft))
    assertEquals(listOf(draft), deserializeDrafts(json))
    assertTrue(deserializeDrafts("{bad json").isEmpty())
    assertTrue(deserializeDrafts(null).isEmpty())
    assertTrue(deserializeFingerprints("not-an-array").isEmpty())
  }

  @Test
  fun trayEvictionAndSignOutCleanup_enforce24hMax20AndWipeAllState() {
    val (backing, stateStore) = createActiveStore()
    val presenter = FakeNotificationPromptPresenter()
    val pipeline = NotificationCapturePipeline(stateStore, presenter) { basePostTime + 30_000L }

    for (i in 1..25) {
      pipeline.handlePostedNotification(
        RawAndroidNotification(
          packageName = "com.mservice.momotransfer",
          title = "MoMo",
          text = "Bạn đã thanh toán ${i * 1000}đ tại Canteen $i",
          postTime = basePostTime + i * 1_000L,
        )
      )
    }

    val capped = stateStore.readTray(nowMs = basePostTime + 30_000L)
    assertEquals(20, capped.items.size)
    // Most recent items kept first.
    assertEquals(25_000L, capped.items.first().amount)
    assertEquals(6_000L, capped.items.last().amount)

    // After 24h + 1 minute, all drafts expire.
    val expired = stateStore.readTray(nowMs = basePostTime + 24L * 60L * 60L * 1000L + 60_000L)
    assertTrue(expired.items.isEmpty())

    // Every posted confirmation prompt sets the 24h tray retention timeout.
    assertEquals(
      NotificationCaptureTrayConstants.TRAY_RETENTION_MS,
      presenter.posted.first().timeoutAfterMs,
    )

    // Sign-out wipes config, tray drafts, dedup fingerprints, and cancels all tagged prompts.
    pipeline.handleSignOutCleanup()
    assertEquals(20, presenter.cancelled.size)
    assertEquals(1, presenter.cancelAllCalls)
    assertNull(backing.getString(NotificationCaptureConstants.KEY_TRAY_ITEMS))
    assertNull(backing.getString(NotificationCaptureConstants.KEY_DEDUP_FINGERPRINTS))
    assertFalse(stateStore.readConfig().enabled)
    assertFalse(stateStore.readConfig().signedIn)
  }

  @Test
  fun persistedDedupFingerprints_storeOnlyHexHashWithoutRawNotificationText() {
    val (backing, stateStore) = createActiveStore()
    val presenter = FakeNotificationPromptPresenter()
    val pipeline = NotificationCapturePipeline(stateStore, presenter) { basePostTime }

    val first = pipeline.handlePostedNotification(
      RawAndroidNotification(
        packageName = "com.mservice.momotransfer",
        title = "MoMo",
        text = "Bạn đã thanh toán 45.000đ tại Highlands Coffee",
        postTime = basePostTime,
      )
    )
    assertTrue(first is NotificationEvaluationResult.Captured)

    val rawJson = backing.getString(NotificationCaptureConstants.KEY_DEDUP_FINGERPRINTS)
    assertNotNull(rawJson)
    assertFalse(rawJson!!.contains("Highlands"))
    assertFalse(rawJson.contains("com.mservice.momotransfer"))
    assertFalse(rawJson.contains("45000"))

    val stored = deserializeFingerprints(rawJson)
    assertEquals(1, stored.size)
    assertTrue(Regex("^[0-9a-f]{16}$").matches(stored.first().fingerprint))

    // Repost within window is still suppressed using the hashed fingerprint.
    val repost = pipeline.handlePostedNotification(
      RawAndroidNotification(
        packageName = "com.mservice.momotransfer",
        title = "MoMo",
        text = "Bạn đã thanh toán 45.000đ tại Highlands Coffee",
        postTime = basePostTime + 10_000L,
      )
    )
    assertEquals("duplicate", (repost as NotificationEvaluationResult.Ignored).reason)
  }
}
