package expo.modules.notificationcapture

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

/**
 * Android `NotificationCompat` implementation of [NotificationPromptPresenter] (#210).
 *
 * Posts a dedicated high-priority confirmation notification using `VISIBILITY_PRIVATE`
 * so the lock screen displays only the redacted prompt (`CARENTA · Có chi tiêu mới cần xác nhận`).
 * Action buttons use `PendingIntent.getBroadcast` with `FLAG_IMMUTABLE | FLAG_UPDATE_CURRENT`
 * targeting the non-exported [NotificationCaptureActionReceiver].
 */
class AndroidNotificationPromptPresenter(
  private val context: Context,
) : NotificationPromptPresenter {
  private val appContext: Context = context.applicationContext

  private fun ensureConfirmationChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      return
    }
    val manager = appContext.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
      ?: return
    val channel = NotificationChannel(
      NotificationCaptureConstants.CHANNEL_ID_CONFIRM,
      "Xác nhận chi tiêu tự động",
      NotificationManager.IMPORTANCE_HIGH,
    ).apply {
      description = "Thông báo xác nhận nhanh chi tiêu từ MoMo và ứng dụng ngân hàng."
      lockscreenVisibility = Notification.VISIBILITY_PRIVATE
    }
    manager.createNotificationChannel(channel)
  }

  private fun hasPostNotificationsPermission(): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
      return true
    }
    return ContextCompat.checkSelfPermission(
      appContext,
      Manifest.permission.POST_NOTIFICATIONS,
    ) == PackageManager.PERMISSION_GRANTED
  }

  private fun resolveSmallIconResId(): Int {
    val appIcon = appContext.applicationInfo?.icon ?: 0
    return if (appIcon != 0) appIcon else android.R.drawable.ic_dialog_info
  }

  private fun buildBodyPendingIntent(
    draftId: String,
    notificationId: Int,
    deepLinkUri: String,
  ): PendingIntent {
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(deepLinkUri)).apply {
      setPackage(appContext.packageName)
      putExtra(NotificationCaptureConstants.EXTRA_DRAFT_ID, draftId)
      putExtra(NotificationCaptureConstants.EXTRA_NOTIFICATION_ID, notificationId)
      addFlags(
        Intent.FLAG_ACTIVITY_NEW_TASK or
          Intent.FLAG_ACTIVITY_CLEAR_TOP or
          Intent.FLAG_ACTIVITY_SINGLE_TOP
      )
    }
    val requestCode = notificationId xor BODY_REQUEST_CODE_SALT
    return PendingIntent.getActivity(
      appContext,
      requestCode,
      intent,
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
  }

  private fun buildActionPendingIntent(
    payload: ConfirmationPromptPayload,
    action: String,
    requestCodeSalt: Int,
  ): PendingIntent {
    val intent = Intent(appContext, NotificationCaptureActionReceiver::class.java).apply {
      this.action = action
      putExtra(NotificationCaptureConstants.EXTRA_DRAFT_ID, payload.draft.draftId)
      putExtra(NotificationCaptureConstants.EXTRA_NOTIFICATION_ID, payload.notificationId)
      putExtra(NotificationCaptureConstants.EXTRA_IDEMPOTENCY_KEY, payload.draft.idempotencyKey)
    }
    val requestCode = payload.notificationId xor requestCodeSalt
    return PendingIntent.getBroadcast(
      appContext,
      requestCode,
      intent,
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
  }

  override fun postConfirmationPrompt(payload: ConfirmationPromptPayload): Boolean {
    ensureConfirmationChannel()
    if (!hasPostNotificationsPermission()) {
      return false
    }

    val smallIcon = resolveSmallIconResId()

    val publicNotification = NotificationCompat.Builder(appContext, payload.channelId)
      .setSmallIcon(smallIcon)
      .setContentTitle(payload.publicTitle)
      .setContentText(payload.publicText)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .build()

    val confirmPendingIntent = buildActionPendingIntent(
      payload = payload,
      action = NotificationCaptureConstants.ACTION_CONFIRM,
      requestCodeSalt = CONFIRM_REQUEST_CODE_SALT,
    )
    val dismissPendingIntent = buildActionPendingIntent(
      payload = payload,
      action = NotificationCaptureConstants.ACTION_DISMISS,
      requestCodeSalt = DISMISS_REQUEST_CODE_SALT,
    )

    val privateNotification = NotificationCompat.Builder(appContext, payload.channelId)
      .setSmallIcon(smallIcon)
      .setContentTitle(payload.privateTitle)
      .setContentText(payload.privateText)
      .setStyle(NotificationCompat.BigTextStyle().bigText(payload.privateText))
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setAutoCancel(true)
      .setTimeoutAfter(payload.timeoutAfterMs)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
      .setPublicVersion(publicNotification)
      .setContentIntent(
        buildBodyPendingIntent(
          draftId = payload.draft.draftId,
          notificationId = payload.notificationId,
          deepLinkUri = payload.deepLinkUri,
        )
      )
      .addAction(0, payload.confirmActionLabel, confirmPendingIntent)
      .addAction(0, payload.dismissActionLabel, dismissPendingIntent)
      .build()

    return try {
      NotificationManagerCompat.from(appContext).notify(
        NotificationCaptureConstants.NOTIFICATION_TAG,
        payload.notificationId,
        privateNotification,
      )
      true
    } catch (_: SecurityException) {
      false
    }
  }

  override fun postSavedConfirmation(payload: SavedConfirmationPayload): Boolean {
    ensureConfirmationChannel()
    if (!hasPostNotificationsPermission()) {
      return false
    }

    val smallIcon = resolveSmallIconResId()

    val publicNotification = NotificationCompat.Builder(appContext, payload.channelId)
      .setSmallIcon(smallIcon)
      .setContentTitle(payload.publicTitle)
      .setContentText(payload.publicText)
      .setPriority(NotificationCompat.PRIORITY_DEFAULT)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .build()

    val privateNotification = NotificationCompat.Builder(appContext, payload.channelId)
      .setSmallIcon(smallIcon)
      .setContentTitle(payload.privateTitle)
      .setContentText(payload.privateText)
      .setPriority(NotificationCompat.PRIORITY_DEFAULT)
      .setAutoCancel(true)
      .setOnlyAlertOnce(true)
      .setTimeoutAfter(payload.timeoutAfterMs)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
      .setPublicVersion(publicNotification)
      .build()

    return try {
      NotificationManagerCompat.from(appContext).notify(
        NotificationCaptureConstants.NOTIFICATION_TAG,
        payload.notificationId,
        privateNotification,
      )
      true
    } catch (_: SecurityException) {
      false
    }
  }

  override fun postFallbackPrompt(payload: FallbackPromptPayload): Boolean {
    ensureConfirmationChannel()
    if (!hasPostNotificationsPermission()) {
      return false
    }

    val smallIcon = resolveSmallIconResId()

    val publicNotification = NotificationCompat.Builder(appContext, payload.channelId)
      .setSmallIcon(smallIcon)
      .setContentTitle(payload.publicTitle)
      .setContentText(payload.publicText)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .build()

    val privateNotification = NotificationCompat.Builder(appContext, payload.channelId)
      .setSmallIcon(smallIcon)
      .setContentTitle(payload.privateTitle)
      .setContentText(payload.privateText)
      .setStyle(NotificationCompat.BigTextStyle().bigText(payload.privateText))
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setAutoCancel(true)
      .setOnlyAlertOnce(true)
      .setTimeoutAfter(payload.timeoutAfterMs)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
      .setPublicVersion(publicNotification)
      .setContentIntent(
        buildBodyPendingIntent(
          draftId = payload.draftId,
          notificationId = payload.notificationId,
          deepLinkUri = payload.deepLinkUri,
        )
      )
      .build()

    return try {
      NotificationManagerCompat.from(appContext).notify(
        NotificationCaptureConstants.NOTIFICATION_TAG,
        payload.notificationId,
        privateNotification,
      )
      true
    } catch (_: SecurityException) {
      false
    }
  }

  override fun cancelConfirmationPrompt(notificationId: Int) {
    try {
      NotificationManagerCompat.from(appContext).cancel(
        NotificationCaptureConstants.NOTIFICATION_TAG,
        notificationId,
      )
    } catch (_: SecurityException) {
      // Ignore missing permission on cancel.
    }
  }

  override fun cancelAllConfirmationPrompts() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
      return
    }
    val manager = appContext.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
      ?: return
    try {
      for (sbn in manager.activeNotifications) {
        if (sbn.tag == NotificationCaptureConstants.NOTIFICATION_TAG) {
          manager.cancel(sbn.tag, sbn.id)
        }
      }
    } catch (_: SecurityException) {
      // Ignore missing permission on cancel.
    }
  }

  private companion object {
    const val BODY_REQUEST_CODE_SALT = 0x1001
    const val CONFIRM_REQUEST_CODE_SALT = 0x2002
    const val DISMISS_REQUEST_CODE_SALT = 0x3003
  }
}
