package expo.modules.notificationcapture

import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

/**
 * Android NotificationListenerService foundation for CARENTA Notification Capture (#209).
 *
 * Strictly ignores notifications unless Notification Capture is enabled, the user
 * is signed in, and the source package is in the synced v1 allowlist. Never logs
 * raw notification text. Live parsing and VISIBILITY_PRIVATE prompt posting are
 * wired in #210.
 */
class CarentaNotificationListenerService : NotificationListenerService() {
  override fun onNotificationPosted(sbn: StatusBarNotification?) {
    val pkg = sbn?.packageName ?: return
    val stateStore = openNotificationCaptureStateStore(applicationContext)
    if (!stateStore.isCaptureActiveForPackage(pkg)) {
      return
    }
    // Live on-device parsing, dedup, 24h tray storage, and VISIBILITY_PRIVATE
    // notification posting are implemented in #210.
  }

  override fun onListenerDisconnected() {
    super.onListenerDisconnected()
    val config = openNotificationCaptureStateStore(applicationContext).readConfig()
    if (config.enabled && config.signedIn) {
      requestRebindIfPossible(applicationContext)
    }
  }

  companion object {
    /**
     * Safely requests Android to rebind the NotificationListenerService on API 24+.
     * Returns false when unsupported or when the OS refuses the rebind call.
     */
    fun requestRebindIfPossible(context: Context): Boolean {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) {
        return false
      }
      return try {
        val component = ComponentName(
          context.applicationContext,
          CarentaNotificationListenerService::class.java,
        )
        requestRebind(component)
        true
      } catch (_: RuntimeException) {
        false
      }
    }
  }
}
