package expo.modules.notificationcapture

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private class ConfirmInMemoryKeyValueStore : KeyValueStore {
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

private class ConfirmFakePresenter : NotificationPromptPresenter {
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

private class FakeAuthSessionReader(
  private val session: StoredAuthSession?,
) : AuthSessionReader {
  override fun readSession(): StoredAuthSession? = session
}

private class FakeSecureKeyValueReader(
  private val entries: Map<String, String>,
) : SecureKeyValueReader {
  override fun getString(key: String): String? = entries[key]
}

private class FakeTransactionConfirmHttpTransport(
  private val responses: ArrayDeque<TransactionConfirmHttpResult>,
) : TransactionConfirmHttpTransport {
  val requests: MutableList<TransactionConfirmHttpRequest> = mutableListOf()

  constructor(vararg results: TransactionConfirmHttpResult) : this(ArrayDeque(results.toList()))

  override fun postTransaction(
    request: TransactionConfirmHttpRequest,
  ): TransactionConfirmHttpResult {
    requests.add(request)
    return responses.removeFirst()
  }
}

class NotificationCaptureConfirmTest {
  private val basePostTime = 1_798_511_400_000L // 2026-12-29T02:30:00Z -> 2026-12-29 09:30 Asia/Ho_Chi_Minh
  private val baseEpochSec = basePostTime / 1000L

  private fun seedStoreWithDraft(
    signedIn: Boolean = true,
    apiBaseUrl: String? = "https://api.carenta.example/",
    amount: Long = 45_000L,
    note: String = "Highlands Coffee",
    category: String = "food",
    categoryLabel: String = "Ăn uống",
    idempotencyKey: String = "notif-momo-0123456789abcdef",
  ): Pair<NotificationCaptureStateStore, NotificationCaptureDraft> {
    val backing = ConfirmInMemoryKeyValueStore()
    val stateStore = NotificationCaptureStateStore(backing)
    stateStore.syncConfig(
      NotificationCaptureBridgeConfig(
        enabled = true,
        signedIn = signedIn,
        enabledPackages = NotificationCaptureConstants.V1_ALLOWED_PACKAGES,
        apiBaseUrl = apiBaseUrl,
      )
    )
    val draft = NotificationCaptureDraft(
      draftId = idempotencyKey,
      sourceId = "momo",
      sourceLabel = "MoMo",
      packageName = "com.mservice.momotransfer",
      kind = "expense",
      amount = amount,
      category = category,
      categoryLabel = categoryLabel,
      note = note,
      date = "2026-12-29",
      time = "09:30",
      postTime = basePostTime,
      capturedAtMs = basePostTime,
      idempotencyKey = idempotencyKey,
    )
    backing.edit {
      putString(NotificationCaptureConstants.KEY_TRAY_ITEMS, serializeDrafts(listOf(draft)))
      putString(
        NotificationCaptureConstants.KEY_DEDUP_FINGERPRINTS,
        serializeFingerprints(
          listOf(DedupFingerprintEntry(fingerprint = "a1b2c3d4e5f60718", postTime = basePostTime))
        ),
      )
    }
    return stateStore to draft
  }

  private fun validSession(expiresAtSec: Long = baseEpochSec + 3600L) = StoredAuthSession(
    accessToken = "jwt-test-token",
    expiresAtEpochSeconds = expiresAtSec,
  )

  @Test
  fun confirmDraft_http201_postsContractUpdatesSavedNotificationAndRemovesDraft() {
    val (stateStore, draft) = seedStoreWithDraft()
    val presenter = ConfirmFakePresenter()
    val transport = FakeTransactionConfirmHttpTransport(
      TransactionConfirmHttpResult.HttpResponse(statusCode = 201, body = """{"id":"tx-1"}""")
    )
    val coordinator = NotificationCaptureConfirmCoordinator(
      stateStore = stateStore,
      sessionReader = FakeAuthSessionReader(validSession()),
      httpTransport = transport,
      presenter = presenter,
      clock = { basePostTime },
    )

    val outcome = coordinator.confirmDraft(draft.draftId, notificationId = 77)
    assertEquals(BackgroundConfirmOutcome.Saved(draft.draftId), outcome)

    // Verify exact HTTP contract
    assertEquals(1, transport.requests.size)
    val req = transport.requests.first()
    assertEquals("https://api.carenta.example/api/v1/transactions", req.url)
    assertEquals("jwt-test-token", req.bearerToken)
    val bodyObj = parseJsonObject(req.jsonBody)
    assertNotNull(bodyObj)
    assertEquals("expense", bodyObj!!["kind"])
    assertEquals(45_000L, bodyObj["amount"])
    assertEquals("food", bodyObj["category"])
    assertEquals("2026-12-29", bodyObj["date"])
    assertEquals("Highlands Coffee", bodyObj["note"])
    assertEquals(draft.idempotencyKey, bodyObj["idempotency_key"])
    assertEquals(false, bodyObj["confirm_large_amount"])

    // Verify saved notification and lock-screen redaction
    assertEquals(1, presenter.saved.size)
    assertTrue(presenter.fallbacks.isEmpty())
    val saved = presenter.saved.first()
    assertEquals(77, saved.notificationId)
    assertEquals("Đã ghi 45.000đ · Ăn uống", saved.privateTitle)
    assertEquals("Highlands Coffee", saved.privateText)
    assertEquals("CARENTA · Đã ghi chi tiêu", saved.publicTitle)
    assertFalse(saved.publicTitle.contains("45.000"))
    assertFalse(saved.publicText.contains("Highlands"))

    // Draft removed from tray while dedup fingerprint is preserved
    val trayAfter = stateStore.readTray(nowMs = basePostTime)
    assertTrue(trayAfter.items.isEmpty())
    assertEquals(1, trayAfter.recentFingerprints.size)
  }

  @Test
  fun confirmDraft_http200_idempotentReplayAndSubsequentRunNoOps() {
    val (stateStore, draft) = seedStoreWithDraft()
    val presenter = ConfirmFakePresenter()
    val transport = FakeTransactionConfirmHttpTransport(
      TransactionConfirmHttpResult.HttpResponse(statusCode = 200, body = """{"id":"tx-1"}""")
    )
    val coordinator = NotificationCaptureConfirmCoordinator(
      stateStore = stateStore,
      sessionReader = FakeAuthSessionReader(validSession()),
      httpTransport = transport,
      presenter = presenter,
      clock = { basePostTime },
    )

    assertEquals("carenta_confirm_${draft.idempotencyKey}", buildConfirmUniqueWorkName(draft.idempotencyKey))

    val first = coordinator.confirmDraft(draft.draftId, notificationId = 88)
    assertEquals(BackgroundConfirmOutcome.Saved(draft.draftId), first)
    assertEquals(1, transport.requests.size)

    // Second invocation after draft removal cancels the notification with zero HTTP calls.
    val second = coordinator.confirmDraft(draft.draftId, notificationId = 88)
    assertEquals(BackgroundConfirmOutcome.DraftNotFound(draft.draftId), second)
    assertEquals(1, transport.requests.size)
    assertEquals(listOf(88), presenter.cancelled)
  }

  @Test
  fun confirmDraft_offlineFailure_neverRetriesKeepsDraftAndPostsTapToSaveFallback() {
    val (stateStore, draft) = seedStoreWithDraft()
    val presenter = ConfirmFakePresenter()
    val transport = FakeTransactionConfirmHttpTransport(
      TransactionConfirmHttpResult.NetworkFailure("UnknownHostException")
    )
    val coordinator = NotificationCaptureConfirmCoordinator(
      stateStore = stateStore,
      sessionReader = FakeAuthSessionReader(validSession()),
      httpTransport = transport,
      presenter = presenter,
      clock = { basePostTime },
    )

    val outcome = coordinator.confirmDraft(draft.draftId, notificationId = 12)
    assertEquals(
      BackgroundConfirmOutcome.TapToSaveFallback(draft.draftId, "network_failure"),
      outcome,
    )
    assertEquals(1, transport.requests.size)
    assertTrue(presenter.saved.isEmpty())
    assertEquals(1, presenter.fallbacks.size)
    val fallback = presenter.fallbacks.first()
    assertEquals("Chạm để lưu", fallback.privateTitle)
    assertTrue(fallback.deepLinkUri.startsWith("carenta://capture/confirm?draftId=${draft.draftId}"))
    assertFalse(fallback.publicTitle.contains("45.000"))
    assertEquals(1, stateStore.readTray(nowMs = basePostTime).items.size)
  }

  @Test
  fun confirmDraft_expiredJwt_andHttp401_neverRefreshAndPostTapToSaveFallback() {
    // Expired JWT -> zero HTTP calls
    val (expiredStore, expiredDraft) = seedStoreWithDraft()
    val expiredPresenter = ConfirmFakePresenter()
    val expiredTransport = FakeTransactionConfirmHttpTransport()
    val expiredCoordinator = NotificationCaptureConfirmCoordinator(
      stateStore = expiredStore,
      sessionReader = FakeAuthSessionReader(validSession(expiresAtSec = baseEpochSec)),
      httpTransport = expiredTransport,
      presenter = expiredPresenter,
      clock = { basePostTime },
    )
    val expiredOutcome = expiredCoordinator.confirmDraft(expiredDraft.draftId, notificationId = 21)
    assertEquals(
      BackgroundConfirmOutcome.TapToSaveFallback(expiredDraft.draftId, "expired_jwt"),
      expiredOutcome,
    )
    assertTrue(expiredTransport.requests.isEmpty())
    assertEquals("Chạm để lưu", expiredPresenter.fallbacks.first().privateTitle)
    assertEquals(1, expiredStore.readTray(nowMs = basePostTime).items.size)

    // HTTP 401 -> single HTTP call, no refresh retry
    val (store401, draft401) = seedStoreWithDraft()
    val presenter401 = ConfirmFakePresenter()
    val transport401 = FakeTransactionConfirmHttpTransport(
      TransactionConfirmHttpResult.HttpResponse(
        statusCode = 401,
        body = """{"error":{"code":"AUTH_REQUIRED","message":"Invalid token","request_id":"r1"}}""",
      )
    )
    val coordinator401 = NotificationCaptureConfirmCoordinator(
      stateStore = store401,
      sessionReader = FakeAuthSessionReader(validSession()),
      httpTransport = transport401,
      presenter = presenter401,
      clock = { basePostTime },
    )
    val outcome401 = coordinator401.confirmDraft(draft401.draftId, notificationId = 22)
    assertEquals(
      BackgroundConfirmOutcome.TapToSaveFallback(draft401.draftId, "unauthorized_401"),
      outcome401,
    )
    assertEquals(1, transport401.requests.size)
    assertEquals("Chạm để lưu", presenter401.fallbacks.first().privateTitle)
    assertEquals(1, store401.readTray(nowMs = basePostTime).items.size)
  }

  @Test
  fun confirmDraft_missingSessionSignedOutOrMissingBaseUrl_fallBackWithoutHttp() {
    val cases = listOf(
      Triple(false, "https://api.carenta.example", validSession()) to "signed_out",
      Triple(true, null, validSession()) to "missing_api_base_url",
      Triple(true, "https://api.carenta.example", null) to "missing_session",
    )

    for ((setup, expectedReason) in cases) {
      val (signedIn, baseUrl, session) = setup
      val (stateStore, draft) = seedStoreWithDraft(signedIn = signedIn, apiBaseUrl = baseUrl)
      val presenter = ConfirmFakePresenter()
      val transport = FakeTransactionConfirmHttpTransport()
      val coordinator = NotificationCaptureConfirmCoordinator(
        stateStore = stateStore,
        sessionReader = FakeAuthSessionReader(session),
        httpTransport = transport,
        presenter = presenter,
        clock = { basePostTime },
      )
      val outcome = coordinator.confirmDraft(draft.draftId, notificationId = 31)
      assertEquals(
        BackgroundConfirmOutcome.TapToSaveFallback(draft.draftId, expectedReason),
        outcome,
      )
      assertTrue(transport.requests.isEmpty())
      assertEquals("Chạm để lưu", presenter.fallbacks.first().privateTitle)
      assertEquals(1, stateStore.readTray(nowMs = basePostTime).items.size)
    }
  }

  @Test
  fun confirmDraft_largeAmountConfirmationRequired_neverAutoConfirmsAndPostsMu01Fallback() {
    val (stateStore, draft) = seedStoreWithDraft(amount = 5_000_000L, note = "Laptop repair")
    val presenter = ConfirmFakePresenter()
    val transport = FakeTransactionConfirmHttpTransport(
      TransactionConfirmHttpResult.HttpResponse(
        statusCode = 422,
        body = """{"error":{"code":"LARGE_AMOUNT_CONFIRMATION_REQUIRED","message":"Confirm it","request_id":"r2"}}""",
      )
    )
    val coordinator = NotificationCaptureConfirmCoordinator(
      stateStore = stateStore,
      sessionReader = FakeAuthSessionReader(validSession()),
      httpTransport = transport,
      presenter = presenter,
      clock = { basePostTime },
    )

    val outcome = coordinator.confirmDraft(draft.draftId, notificationId = 44)
    assertEquals(BackgroundConfirmOutcome.LargeAmountConfirmationRequired(draft.draftId), outcome)
    assertEquals(1, transport.requests.size)
    val sentBody = parseJsonObject(transport.requests.first().jsonBody)!!
    assertEquals(false, sentBody["confirm_large_amount"])

    assertTrue(presenter.saved.isEmpty())
    assertEquals(1, presenter.fallbacks.size)
    val fallback = presenter.fallbacks.first()
    assertEquals("Số tiền lớn — chạm để xác nhận lại", fallback.privateTitle)
    assertTrue(fallback.deepLinkUri.startsWith("carenta://capture/confirm?draftId=${draft.draftId}"))
    assertTrue(fallback.deepLinkUri.contains("reason=large_amount"))
    assertFalse(fallback.publicTitle.contains("5.000.000"))
    assertEquals(1, stateStore.readTray(nowMs = basePostTime).items.size)
  }

  @Test
  fun confirmDraft_other422Error_negativeControlUsesTapToSaveFallback() {
    val (stateStore, draft) = seedStoreWithDraft()
    val presenter = ConfirmFakePresenter()
    val transport = FakeTransactionConfirmHttpTransport(
      TransactionConfirmHttpResult.HttpResponse(
        statusCode = 422,
        body = """{"error":{"code":"VALIDATION_ERROR","message":"Invalid field","request_id":"r3"}}""",
      )
    )
    val coordinator = NotificationCaptureConfirmCoordinator(
      stateStore = stateStore,
      sessionReader = FakeAuthSessionReader(validSession()),
      httpTransport = transport,
      presenter = presenter,
      clock = { basePostTime },
    )

    val outcome = coordinator.confirmDraft(draft.draftId, notificationId = 45)
    assertEquals(
      BackgroundConfirmOutcome.TapToSaveFallback(draft.draftId, "http_error"),
      outcome,
    )
    assertEquals("Chạm để lưu", presenter.fallbacks.first().privateTitle)
    assertFalse(presenter.fallbacks.first().deepLinkUri.contains("reason=large_amount"))
  }

  @Test
  fun authSessionStoreReader_reassemblesV2ChunksFallsBackToV1AndFailsClosed() {
    val fullSessionJson =
      """{"accessToken":"tok-abc","refreshToken":"ref-xyz","expiresAt":1800000000,"user":{"id":"u1","email":"a@b.vn","role":"authenticated"}}"""
    val mid = fullSessionJson.length / 2
    val v2Reader = AuthSessionStoreReader(
      FakeSecureKeyValueReader(
        mapOf(
          AuthSessionStorageConstants.MANIFEST_KEY to """{"v":2,"gen":3,"chunks":2}""",
          AuthSessionStorageConstants.sessionChunkKey(3, 0) to fullSessionJson.substring(0, mid),
          AuthSessionStorageConstants.sessionChunkKey(3, 1) to fullSessionJson.substring(mid),
          AuthSessionStorageConstants.LEGACY_SESSION_KEY to
            """{"accessToken":"stale-v1","expiresAt":1700000000}""",
        )
      )
    )
    assertEquals(
      StoredAuthSession(accessToken = "tok-abc", expiresAtEpochSeconds = 1_800_000_000L),
      v2Reader.readSession(),
    )

    // v1 fallback when manifest is absent
    val v1Reader = AuthSessionStoreReader(
      FakeSecureKeyValueReader(
        mapOf(
          AuthSessionStorageConstants.LEGACY_SESSION_KEY to
            """{"accessToken":"v1-tok","expiresAt":1800000123.7}"""
        )
      )
    )
    assertEquals(
      StoredAuthSession(accessToken = "v1-tok", expiresAtEpochSeconds = 1_800_000_123L),
      v1Reader.readSession(),
    )

    // Fail closed when v2 manifest exists but chunk is missing (must NOT fall back to v1)
    val missingChunkReader = AuthSessionStoreReader(
      FakeSecureKeyValueReader(
        mapOf(
          AuthSessionStorageConstants.MANIFEST_KEY to """{"v":2,"gen":1,"chunks":2}""",
          AuthSessionStorageConstants.sessionChunkKey(1, 0) to """{"accessToken":"part",""",
          AuthSessionStorageConstants.LEGACY_SESSION_KEY to
            """{"accessToken":"stale-v1","expiresAt":1800000000}""",
        )
      )
    )
    assertNull(missingChunkReader.readSession())

    // Fail closed on malformed manifest
    val badManifestReader = AuthSessionStoreReader(
      FakeSecureKeyValueReader(
        mapOf(AuthSessionStorageConstants.MANIFEST_KEY to """{"v":99,"gen":1,"chunks":1}""")
      )
    )
    assertNull(badManifestReader.readSession())

    // Fail closed on blank accessToken or missing expiresAt
    val badSessionReader = AuthSessionStoreReader(
      FakeSecureKeyValueReader(
        mapOf(AuthSessionStorageConstants.LEGACY_SESSION_KEY to """{"accessToken":"","expiresAt":1800000000}""")
      )
    )
    assertNull(badSessionReader.readSession())
  }

  @Test
  fun serializeConfirmTransactionRequestBody_escapesJsonAndTruncatesLongNoteTo255() {
    val longNote = "  Quán \"Phở\"\\Q1\n" + "a".repeat(300)
    val (_, draft) = seedStoreWithDraft(note = longNote)
    val json = serializeConfirmTransactionRequestBody(draft)
    val parsed = parseJsonObject(json)
    assertNotNull(parsed)
    val note = parsed!!["note"] as String
    assertEquals(255, note.length)
    assertTrue(note.startsWith("Quán \"Phở\"\\Q1\n"))
    assertEquals(false, parsed["confirm_large_amount"])

    // Blank note serializes as JSON null and omits trailing separator in fallback text.
    val (_, blankDraft) = seedStoreWithDraft(note = "   ")
    val blankParsed = parseJsonObject(serializeConfirmTransactionRequestBody(blankDraft))!!
    assertNull(blankParsed["note"])
    assertEquals("45.000đ · Ăn uống", buildTapToSaveFallbackPayload(blankDraft, 9).privateText)
  }
}
