package expo.modules.notificationcapture

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.workDataOf

/**
 * Non-exported BroadcastReceiver for CARENTA confirmation notification actions (#209, #210, #212).
 *
 * Complies with Android 12+ notification trampoline restrictions: never calls
 * `startActivity()`, never performs network I/O in `onReceive()` / `goAsync()`,
 * and never logs raw notification text. On `Xác nhận`, enqueues a unique
 * `WorkManager` `OneTimeWorkRequest` keyed by the draft's `idempotency_key`
 * with no network constraint so offline taps fail fast to `Chạm để lưu` (ADR-0001).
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
        val draftId = intent.getStringExtra(NotificationCaptureConstants.EXTRA_DRAFT_ID)
        if (draftId.isNullOrBlank()) {
          return
        }
        val rawNotificationId =
          intent.getIntExtra(NotificationCaptureConstants.EXTRA_NOTIFICATION_ID, -1)
        val notificationId = rawNotificationId.takeIf { it > 0 } ?: notificationIdForDraft(draftId)
        val idempotencyKey = intent.getStringExtra(NotificationCaptureConstants.EXTRA_IDEMPOTENCY_KEY)
          ?.takeIf { it.isNotBlank() }
          ?: draftId

        val workRequest = OneTimeWorkRequestBuilder<NotificationCaptureConfirmWorker>()
          .setInputData(
            workDataOf(
              NotificationCaptureConfirmWorker.KEY_DRAFT_ID to draftId,
              NotificationCaptureConfirmWorker.KEY_NOTIFICATION_ID to notificationId,
            )
          )
          .build()

        WorkManager.getInstance(context.applicationContext).enqueueUniqueWork(
          buildConfirmUniqueWorkName(idempotencyKey),
          ExistingWorkPolicy.KEEP,
          workRequest,
        )
      }
      else -> return
    }
  }
}
