package expo.modules.appusage

import android.app.AppOpsManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.os.Build
import android.os.Process
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val DAY_MS = 86_400_000L
private const val MAX_DAYS = 7

/** Reads how long groups of apps were used, after the student grants Usage Access (#222). */
class CarentaAppUsageModule : Module() {
  private val context: Context
    get() = requireNotNull(appContext.reactContext) { "React context is not available" }

  @Suppress("DEPRECATION")
  private fun isGranted(ctx: Context): Boolean {
    val appOps = ctx.getSystemService(Context.APP_OPS_SERVICE) as? AppOpsManager ?: return false
    val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      appOps.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), ctx.packageName)
    } else {
      appOps.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), ctx.packageName)
    }
    return mode == AppOpsManager.MODE_ALLOWED
  }

  private fun infoOf(ctx: Context, packageName: String): ApplicationInfo? {
    return try {
      ctx.packageManager.getApplicationInfo(packageName, 0)
    } catch (_: PackageManager.NameNotFoundException) {
      null
    }
  }

  private fun isGame(info: ApplicationInfo?): Boolean {
    return info != null &&
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
      info.category == ApplicationInfo.CATEGORY_GAME
  }

  @Suppress("DEPRECATION")
  private fun readEvents(ctx: Context, startMs: Long, endMs: Long): List<ForegroundEvent> {
    val manager = ctx.getSystemService(Context.USAGE_STATS_SERVICE) as? UsageStatsManager
      ?: return emptyList()
    // Null while the phone has not been unlocked since it started.
    val usageEvents: UsageEvents = manager.queryEvents(startMs, endMs) ?: return emptyList()
    val result = mutableListOf<ForegroundEvent>()
    val event = UsageEvents.Event()
    while (usageEvents.hasNextEvent()) {
      usageEvents.getNextEvent(event)
      // The same values as ACTIVITY_RESUMED and ACTIVITY_PAUSED, which need Android 10.
      val isResumed = event.eventType == UsageEvents.Event.MOVE_TO_FOREGROUND
      if (isResumed || event.eventType == UsageEvents.Event.MOVE_TO_BACKGROUND) {
        val name = event.packageName ?: continue
        result.add(ForegroundEvent(name, event.timeStamp, isResumed))
      }
    }
    return result
  }

  override fun definition() = ModuleDefinition {
    Name("CarentaAppUsage")

    AsyncFunction("isAccessGranted") {
      return@AsyncFunction isGranted(context)
    }

    AsyncFunction("openAccessSettings") {
      return@AsyncFunction try {
        context.startActivity(
          Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        )
        true
      } catch (_: RuntimeException) {
        false
      }
    }

    AsyncFunction("getUsage") { days: Int ->
      val ctx = context
      if (!isGranted(ctx)) {
        return@AsyncFunction emptyList<Map<String, Any>>()
      }
      val endMs = System.currentTimeMillis()
      val startMs = endMs - days.coerceIn(1, MAX_DAYS) * DAY_MS
      val infos = mutableMapOf<String, ApplicationInfo?>()
      val summary = summarizeUsage(readEvents(ctx, startMs, endMs), endMs) { name ->
        KNOWN_APPS[name]
          ?: if (isGame(infos.getOrPut(name) { infoOf(ctx, name) })) AppGroup.GAME else null
      }
      return@AsyncFunction summary.map { usage ->
        mapOf(
          "group" to usage.group.id,
          "apps" to usage.packages.map { name ->
            infoOf(ctx, name)?.let { ctx.packageManager.getApplicationLabel(it).toString() } ?: name
          },
          "minutes" to usage.minutes,
          "nightMinutes" to usage.nightMinutes,
          "opens" to usage.opens,
        )
      }
    }
  }
}
