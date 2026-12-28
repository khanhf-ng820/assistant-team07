package expo.modules.notificationcapture

import android.content.Context
import android.content.SharedPreferences

/**
 * Android SharedPreferences-backed implementation of [KeyValueStore].
 */
class SharedPreferencesKeyValueStore(
  private val prefs: SharedPreferences,
) : KeyValueStore {
  override fun getString(key: String): String? = prefs.getString(key, null)

  override fun putString(key: String, value: String?) {
    val editor = prefs.edit()
    if (value == null) {
      editor.remove(key)
    } else {
      editor.putString(key, value)
    }
    editor.apply()
  }

  override fun getBoolean(key: String, defaultValue: Boolean): Boolean =
    prefs.getBoolean(key, defaultValue)

  override fun putBoolean(key: String, value: Boolean) {
    prefs.edit().putBoolean(key, value).apply()
  }

  override fun getStringSet(key: String): Set<String> {
    return prefs.getStringSet(key, emptySet())?.toSet() ?: emptySet()
  }

  override fun putStringSet(key: String, value: Set<String>) {
    prefs.edit().putStringSet(key, value.toSet()).apply()
  }

  override fun edit(block: KeyValueEditor.() -> Unit) {
    val editor = prefs.edit()
    object : KeyValueEditor {
      override fun putString(key: String, value: String?) {
        if (value == null) {
          editor.remove(key)
        } else {
          editor.putString(key, value)
        }
      }

      override fun putBoolean(key: String, value: Boolean) {
        editor.putBoolean(key, value)
      }

      override fun putStringSet(key: String, value: Set<String>) {
        editor.putStringSet(key, value.toSet())
      }
    }.block()
    editor.apply()
  }

  override fun clear() {
    prefs.edit().clear().apply()
  }
}

fun openNotificationCaptureStateStore(context: Context): NotificationCaptureStateStore {
  val prefs = context.applicationContext.getSharedPreferences(
    NotificationCaptureConstants.PREFS_NAME,
    Context.MODE_PRIVATE,
  )
  return NotificationCaptureStateStore(SharedPreferencesKeyValueStore(prefs))
}
