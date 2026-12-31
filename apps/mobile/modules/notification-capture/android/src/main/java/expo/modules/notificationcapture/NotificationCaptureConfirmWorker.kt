package expo.modules.notificationcapture

import android.content.Context
import androidx.work.Worker
import androidx.work.WorkerParameters

/**
 * WorkManager worker executing background 1-tap `Xác nhận` confirmation (#212).
 *
 * Always returns [Result.success] (never [Result.retry]) so WorkManager never silently
 * queues an offline financial write after failure, preserving ADR-0001.
 */
class NotificationCaptureConfirmWorker(
  appContext: Context,
  params: WorkerParameters,
) : Worker(appContext, params) {
  override fun doWork(): Result {
    val draftId = inputData.getString(KEY_DRAFT_ID)
    if (draftId.isNullOrBlank()) {
      return Result.success()
    }
    val rawNotificationId = inputData.getInt(KEY_NOTIFICATION_ID, -1)
    val notificationId = rawNotificationId.takeIf { it > 0 }

    val coordinator = NotificationCaptureConfirmCoordinator(
      stateStore = openNotificationCaptureStateStore(applicationContext),
      sessionReader = AuthSessionStoreReader(AndroidExpoSecureStoreReader(applicationContext)),
      httpTransport = HttpUrlConnectionTransactionTransport(),
      presenter = AndroidNotificationPromptPresenter(applicationContext),
    )
    coordinator.confirmDraft(draftId = draftId, notificationId = notificationId)
    return Result.success()
  }

  companion object {
    const val KEY_DRAFT_ID = "draft_id"
    const val KEY_NOTIFICATION_ID = "notification_id"
  }
}
