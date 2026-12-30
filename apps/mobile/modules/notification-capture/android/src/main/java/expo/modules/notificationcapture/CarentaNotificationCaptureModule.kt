package expo.modules.notificationcapture

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import androidx.core.content.ContextCompat
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

class SyncConfigurationRecord : Record {
  @Field var enabled: Boolean = false
  @Field var signedIn: Boolean = false
  @Field var enabledPackages: List<String> = emptyList()
  @Field var apiBaseUrl: String? = null
}

/**
 * Expo Module bridge exposing Android Notification Access status, system settings
 * navigation, POST_NOTIFICATIONS permission checks/requests, configuration sync,
 * listener rebind, and sign-out cleanup to JS (#209).
 */
class CarentaNotificationCaptureModule : Module() {
  private val context: Context
    get() = requireNotNull(appContext.reactContext) {
      "React context is not available"
    }

  private fun isAccessGranted(ctx: Context): Boolean {
    val flatListeners = Settings.Secure.getString(
      ctx.contentResolver,
      "enabled_notification_listeners",
    )
    return isNotificationListenerEnabledInSetting(
      flatEnabledListeners = flatListeners,
      packageName = ctx.packageName,
      serviceClassName = CarentaNotificationListenerService::class.java.name,
    )
  }

  private object PermissionStatus {
    const val GRANTED = "granted"
    const val DENIED = "denied"
    const val UNAVAILABLE = "unavailable"
  }

  private fun hasPostNotificationsPermission(ctx: Context): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
      return true
    }
    return ContextCompat.checkSelfPermission(
      ctx,
      Manifest.permission.POST_NOTIFICATIONS,
    ) == PackageManager.PERMISSION_GRANTED
  }

  private fun configToMap(config: NotificationCaptureBridgeConfig): Map<String, Any?> {
    return mapOf(
      "enabled" to config.enabled,
      "signedIn" to config.signedIn,
      "enabledPackages" to config.enabledPackages.toList(),
      "apiBaseUrl" to config.apiBaseUrl,
    )
  }

  private fun draftToMap(draft: NotificationCaptureDraft): Map<String, Any?> {
    return mapOf(
      "draftId" to draft.draftId,
      "sourceId" to draft.sourceId,
      "sourceLabel" to draft.sourceLabel,
      "packageName" to draft.packageName,
      "kind" to draft.kind,
      "amount" to draft.amount,
      "category" to draft.category,
      "categoryLabel" to draft.categoryLabel,
      "note" to draft.note,
      "date" to draft.date,
      "time" to draft.time,
      "postTime" to draft.postTime,
      "capturedAtMs" to draft.capturedAtMs,
      "idempotency_key" to draft.idempotencyKey,
    )
  }

  override fun definition() = ModuleDefinition {
    Name("CarentaNotificationCapture")

    AsyncFunction("isNotificationAccessGranted") {
      return@AsyncFunction isAccessGranted(context)
    }

    AsyncFunction("openNotificationAccessSettings") {
      return@AsyncFunction try {
        val intent = Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
        true
      } catch (_: RuntimeException) {
        false
      }
    }

    AsyncFunction("getPostNotificationsStatus") {
      return@AsyncFunction if (hasPostNotificationsPermission(context)) {
        PermissionStatus.GRANTED
      } else {
        PermissionStatus.DENIED
      }
    }

    AsyncFunction("requestPostNotificationsPermission") { promise: Promise ->
      if (hasPostNotificationsPermission(context)) {
        promise.resolve(PermissionStatus.GRANTED)
        return@AsyncFunction
      }
      val permissionsManager = appContext.permissions
      if (permissionsManager == null) {
        promise.resolve(PermissionStatus.UNAVAILABLE)
        return@AsyncFunction
      }
      permissionsManager.askForPermissions(
        { permissionsResponse ->
          val response = permissionsResponse[Manifest.permission.POST_NOTIFICATIONS]
          val granted = response?.status?.name?.equals("GRANTED", ignoreCase = true) == true
          promise.resolve(if (granted) PermissionStatus.GRANTED else PermissionStatus.DENIED)
        },
        Manifest.permission.POST_NOTIFICATIONS,
      )
    }

    AsyncFunction("syncConfiguration") { input: SyncConfigurationRecord ->
      val stateStore = openNotificationCaptureStateStore(context)
      val saved = stateStore.syncConfig(
        NotificationCaptureBridgeConfig(
          enabled = input.enabled,
          signedIn = input.signedIn,
          enabledPackages = input.enabledPackages.toSet(),
          apiBaseUrl = input.apiBaseUrl,
        )
      )
      return@AsyncFunction configToMap(saved)
    }

    AsyncFunction("getConfiguration") {
      val stateStore = openNotificationCaptureStateStore(context)
      return@AsyncFunction configToMap(stateStore.readConfig())
    }

    AsyncFunction("requestListenerRebind") {
      if (!isAccessGranted(context)) {
        return@AsyncFunction false
      }
      return@AsyncFunction CarentaNotificationListenerService.requestRebindIfPossible(context)
    }

    AsyncFunction("getTrayDrafts") {
      val stateStore = openNotificationCaptureStateStore(context)
      val tray = stateStore.readTray(nowMs = System.currentTimeMillis())
      return@AsyncFunction tray.items.map { draftToMap(it) }
    }

    AsyncFunction("dismissTrayDraft") { draftId: String ->
      val stateStore = openNotificationCaptureStateStore(context)
      val pipeline = NotificationCapturePipeline(
        stateStore = stateStore,
        presenter = AndroidNotificationPromptPresenter(context),
      )
      return@AsyncFunction pipeline.handleDismissAction(draftId = draftId)
    }

    AsyncFunction("setLargeAmountThreshold") { amountVnd: Double ->
      openNotificationCaptureStateStore(context).setLargeAmountThreshold(amountVnd.toLong())
      return@AsyncFunction true
    }

    AsyncFunction("clearNativeState") {
      val stateStore = openNotificationCaptureStateStore(context)
      val pipeline = NotificationCapturePipeline(
        stateStore = stateStore,
        presenter = AndroidNotificationPromptPresenter(context),
      )
      pipeline.handleSignOutCleanup()
      return@AsyncFunction true
    }
  }
}
