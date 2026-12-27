package expo.modules.notificationcapture

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Non-exported BroadcastReceiver for CARENTA confirmation notification actions (#209).
 *
 * Complies with Android 12+ notification trampoline restrictions: never calls
 * `startActivity()` and never logs raw notification text. `Bỏ qua` dismiss logic
 * is wired in #210 and `Xác nhận` WorkManager background confirmation in #212.
 */
class NotificationCaptureActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    when (intent?.action) {
      NotificationCaptureConstants.ACTION_CONFIRM,
      NotificationCaptureConstants.ACTION_DISMISS -> {
        // Handled in #210 (dismiss) and #212 (WorkManager background confirm).
      }
      else -> return
    }
  }
}
