package expo.modules.notificationcapture

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Non-exported BroadcastReceiver for CARENTA confirmation notification actions (#209, #210).
 *
 * Complies with Android 12+ notification trampoline restrictions: never calls
 * `startActivity()`, never performs network I/O on `Bỏ qua`, and never logs raw
 * notification text. `Xác nhận` WorkManager background confirmation is wired in #212.
 */
class NotificationCaptureActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    when (intent?.action) {
      NotificationCaptureConstants.ACTION_DISMISS -> {
        val draftId = intent.getStringExtra(NotificationCaptureConstants.EXTRA_DRAFT_ID)
        val rawNotificationId =
          intent.getIntExtra(NotificationCaptureConstants.EXTRA_NOTIFICATION_ID, -1)
        val notificationId = rawNotificationId.takeIf { it > 0 }
        val appContext = context.applicationContext
        val pipeline = NotificationCapturePipeline(
          stateStore = openNotificationCaptureStateStore(appContext),
          presenter = AndroidNotificationPromptPresenter(appContext),
        )
        pipeline.handleDismissAction(draftId = draftId, notificationId = notificationId)
      }
      NotificationCaptureConstants.ACTION_CONFIRM -> {
        // WorkManager background confirmation is implemented in #212.
      }
      else -> return
    }
  }
}
