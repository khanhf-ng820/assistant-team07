package expo.modules.notificationcapture

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private class InMemoryKeyValueStore : KeyValueStore {
  private val strings = mutableMapOf<String, String?>()
  private val booleans = mutableMapOf<String, Boolean>()
  private val stringSets = mutableMapOf<String, Set<String>>()
  var editCount: Int = 0
    private set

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
    editCount += 1
  }

  override fun clear() {
    strings.clear()
    booleans.clear()
    stringSets.clear()
  }
}

class NotificationCaptureConfigTest {
  @Test
  fun sanitizeEnabledPackages_keepsOnlyAllowlistedV1Sources() {
    val result = sanitizeEnabledPackages(
      listOf(
        " com.mservice.momotransfer ",
        "com.VCB",
        "com.whatsapp",
        "com.evil.bank",
        "",
      )
    )

    assertEquals(setOf("com.mservice.momotransfer", "com.VCB"), result)
  }

  @Test
  fun normalizeApiBaseUrl_trimsAndStripsTrailingSlash() {
    assertEquals(
      "https://api.carenta.example",
      normalizeApiBaseUrl("  https://api.carenta.example///  "),
    )
    assertEquals(
      "http://10.0.2.2:8000",
      normalizeApiBaseUrl("http://10.0.2.2:8000/"),
    )
    assertEquals(
      "http://carenta-api:8000",
      normalizeApiBaseUrl("http://carenta-api:8000/"),
    )
  }

  @Test
  fun normalizeApiBaseUrl_rejectsInvalidSchemesAndEmptyHosts() {
    assertNull(normalizeApiBaseUrl(null))
    assertNull(normalizeApiBaseUrl("   "))
    assertNull(normalizeApiBaseUrl("ftp://api.carenta.example"))
    assertNull(normalizeApiBaseUrl("javascript:alert(1)"))
    assertNull(normalizeApiBaseUrl("https://"))
    assertNull(normalizeApiBaseUrl("http://carenta_api:8000"))
    assertNull(normalizeApiBaseUrl("not-a-url"))
  }

  @Test
  fun isNotificationListenerEnabledInSetting_matchesFullAndRelativeForms() {
    val service = "com.carenta.app.CarentaNotificationListenerService"
    val fullSetting = "com.other.app/.Listener:com.carenta.app/$service"
    val relativeSetting = "com.carenta.app/.CarentaNotificationListenerService:com.other.app/.Other"

    assertTrue(isNotificationListenerEnabledInSetting(fullSetting, "com.carenta.app", service))
    assertTrue(isNotificationListenerEnabledInSetting(relativeSetting, "com.carenta.app", service))
    assertFalse(
      isNotificationListenerEnabledInSetting(
        "com.other.app/$service",
        "com.carenta.app",
        service,
      )
    )
    assertFalse(isNotificationListenerEnabledInSetting(null, "com.carenta.app", service))
    assertFalse(isNotificationListenerEnabledInSetting("", "com.carenta.app", service))
  }

  @Test
  fun stateStore_defaultsToDisabledAndUnsigned() {
    val stateStore = NotificationCaptureStateStore(InMemoryKeyValueStore())
    val config = stateStore.readConfig()

    assertFalse(config.enabled)
    assertFalse(config.signedIn)
    assertTrue(config.enabledPackages.isEmpty())
    assertNull(config.apiBaseUrl)
    assertFalse(stateStore.isCaptureActiveForPackage("com.mservice.momotransfer"))
  }

  @Test
  fun stateStore_syncConfigAndClearStateWorkCorrectly() {
    val backingStore = InMemoryKeyValueStore()
    val stateStore = NotificationCaptureStateStore(backingStore)

    val synced = stateStore.syncConfig(
      NotificationCaptureBridgeConfig(
        enabled = true,
        signedIn = true,
        enabledPackages = setOf("com.mservice.momotransfer", "com.VCB", "com.untrusted.app"),
        apiBaseUrl = "https://api.carenta.example/",
      )
    )

    assertEquals(1, backingStore.editCount)
    assertEquals(setOf("com.mservice.momotransfer", "com.VCB"), synced.enabledPackages)
    assertEquals("https://api.carenta.example", synced.apiBaseUrl)
    assertTrue(stateStore.isCaptureActiveForPackage("com.mservice.momotransfer"))
    assertFalse(stateStore.isCaptureActiveForPackage("com.mbmobile"))
    assertFalse(stateStore.isCaptureActiveForPackage("com.untrusted.app"))

    // Seed extra entries to verify clearState wipes all keys on sign-out.
    backingStore.putString("test_extra_key_1", "[{\"id\":\"1\"}]")
    backingStore.putString("test_extra_key_2", "[\"fp1\"]")

    stateStore.clearState()

    val afterClear = stateStore.readConfig()
    assertFalse(afterClear.enabled)
    assertFalse(afterClear.signedIn)
    assertTrue(afterClear.enabledPackages.isEmpty())
    assertNull(afterClear.apiBaseUrl)
    assertNull(backingStore.getString("test_extra_key_1"))
    assertNull(backingStore.getString("test_extra_key_2"))
    assertFalse(stateStore.isCaptureActiveForPackage("com.mservice.momotransfer"))
  }
}
