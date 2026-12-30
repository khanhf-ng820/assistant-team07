package expo.modules.notificationcapture

import android.app.Notification
import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

/**
 * Android NotificationListenerService for CARENTA Notification Capture (#209, #210).
 *
 * Strictly ignores notifications unless Notification Capture is enabled, the user
 * is signed in, and the source package is in the synced v1 allowlist. Never launches
 * an Activity and never logs or transmits raw notification text.
 */
class CarentaNotificationListenerService : NotificationListenerService() {
  override fun onNotificationPosted(sbn: StatusBarNotification?) {
    if (sbn == null || sbn.isOngoing) {
      return
    }
    val notification = sbn.notification ?: return
    if ((notification.flags and Notification.FLAG_GROUP_SUMMARY) != 0) {
      return
    }

    val pkg = sbn.packageName ?: return
    val stateStore = openNotificationCaptureStateStore(applicationContext)
    if (!stateStore.isCaptureActiveForPackage(pkg)) {
      return
    }

    val extras = notification.extras ?: return
    val raw = RawAndroidNotification(
      packageName = pkg,
      title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString(),
      text = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString(),
      bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString(),
      postTime = if (sbn.postTime > 0L) sbn.postTime else System.currentTimeMillis(),
    )

    val pipeline = NotificationCapturePipeline(
      stateStore = stateStore,
      presenter = AndroidNotificationPromptPresenter(applicationContext),
    )
    pipeline.handlePostedNotification(raw)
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
