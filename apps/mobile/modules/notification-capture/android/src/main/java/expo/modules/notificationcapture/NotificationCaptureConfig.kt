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

  const val ACTION_CONFIRM = "expo.modules.notificationcapture.action.CONFIRM"
  const val ACTION_DISMISS = "expo.modules.notificationcapture.action.DISMISS"

  val V1_ALLOWED_PACKAGES: Set<String> = setOf(
    "com.mservice.momotransfer",
    "com.VCB",
    "vn.com.techcombank.bb.app",
    "com.mbmobile",
    "com.vnpay.bidv",
    "com.vnpay.vpbankonline",
    "mobile.acb.com.vn",
  )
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
    val sanitizedPackages = sanitizeEnabledPackages(config.enabledPackages)
    val normalizedBaseUrl = normalizeApiBaseUrl(config.apiBaseUrl)

    store.edit {
      putBoolean(NotificationCaptureConstants.KEY_ENABLED, config.enabled)
      putBoolean(NotificationCaptureConstants.KEY_SIGNED_IN, config.signedIn)
      putStringSet(NotificationCaptureConstants.KEY_ENABLED_PACKAGES, sanitizedPackages)
      putString(NotificationCaptureConstants.KEY_API_BASE_URL, normalizedBaseUrl)
    }

    return NotificationCaptureBridgeConfig(
      enabled = config.enabled,
      signedIn = config.signedIn,
      enabledPackages = sanitizedPackages,
      apiBaseUrl = normalizedBaseUrl,
    )
  }

  fun readConfig(): NotificationCaptureBridgeConfig {
    return NotificationCaptureBridgeConfig(
      enabled = store.getBoolean(NotificationCaptureConstants.KEY_ENABLED, false),
      signedIn = store.getBoolean(NotificationCaptureConstants.KEY_SIGNED_IN, false),
      enabledPackages = sanitizeEnabledPackages(
        store.getStringSet(NotificationCaptureConstants.KEY_ENABLED_PACKAGES)
      ),
      apiBaseUrl = normalizeApiBaseUrl(store.getString(NotificationCaptureConstants.KEY_API_BASE_URL)),
    )
  }

  /** Clears synced config, tray drafts, and dedup fingerprints on sign-out. */
  fun clearState() {
    store.clear()
  }

  fun isCaptureActiveForPackage(packageName: String): Boolean {
    val config = readConfig()
    return config.enabled &&
      config.signedIn &&
      packageName in NotificationCaptureConstants.V1_ALLOWED_PACKAGES &&
      packageName in config.enabledPackages
  }
}
