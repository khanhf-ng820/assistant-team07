/**
 * Expo config plugin: registers the local Android NotificationListenerService
 * and non-exported action BroadcastReceiver for Notification Capture (#209).
 *
 * Both entries are updated idempotently so running `expo prebuild` multiple
 * times never duplicates services, receivers, or intent filters.
 * `android:foregroundServiceType` is intentionally never set (and stripped if
 * stale) on the NotificationListenerService per Android 14+ rules.
 */
const { AndroidConfig, withAndroidManifest } = require('@expo/config-plugins');

const NOTIFICATION_LISTENER_SERVICE_NAME =
  'expo.modules.notificationcapture.CarentaNotificationListenerService';
const ACTION_RECEIVER_NAME =
  'expo.modules.notificationcapture.NotificationCaptureActionReceiver';
const BIND_NOTIFICATION_LISTENER_PERMISSION =
  'android.permission.BIND_NOTIFICATION_LISTENER_SERVICE';
const NOTIFICATION_LISTENER_INTENT_ACTION =
  'android.service.notification.NotificationListenerService';
const ACTION_CONFIRM = 'expo.modules.notificationcapture.action.CONFIRM';
const ACTION_DISMISS = 'expo.modules.notificationcapture.action.DISMISS';

/**
 * Ensures an entry's `intent-filter` array contains a filter with all
 * specified action names, without duplicating existing filters or actions.
 */
function ensureIntentFilterActions(entry, actionNames) {
  const intentFilters = Array.isArray(entry['intent-filter'])
    ? entry['intent-filter']
    : (entry['intent-filter'] = []);

  const missingActions = actionNames.filter((actionName) => {
    return !intentFilters.some((filter) => {
      const actions = Array.isArray(filter?.action) ? filter.action : [];
      return actions.some((action) => action?.$?.['android:name'] === actionName);
    });
  });

  if (missingActions.length === 0) {
    return;
  }

  let targetFilter = intentFilters.find((filter) => {
    const actions = Array.isArray(filter?.action) ? filter.action : [];
    return actions.some((action) => actionNames.includes(action?.$?.['android:name']));
  });

  if (!targetFilter) {
    targetFilter = { action: [] };
    intentFilters.push(targetFilter);
  } else if (!Array.isArray(targetFilter.action)) {
    targetFilter.action = [];
  }

  for (const actionName of missingActions) {
    targetFilter.action.push({ $: { 'android:name': actionName } });
  }
}

/**
 * Registers `CarentaNotificationListenerService` and
 * `NotificationCaptureActionReceiver` in `AndroidManifest.xml` idempotently.
 */
function addNotificationCaptureToManifest(androidManifest) {
  const mainApplication = AndroidConfig.Manifest.getMainApplicationOrThrow(androidManifest);

  const services = Array.isArray(mainApplication.service)
    ? mainApplication.service
    : (mainApplication.service = []);

  let listenerService = services.find(
    (entry) => entry?.$?.['android:name'] === NOTIFICATION_LISTENER_SERVICE_NAME
  );
  if (!listenerService) {
    listenerService = { $: {} };
    services.push(listenerService);
  }
  listenerService.$ = {
    ...(listenerService.$ ?? {}),
    'android:name': NOTIFICATION_LISTENER_SERVICE_NAME,
    'android:label': '@string/app_name',
    'android:permission': BIND_NOTIFICATION_LISTENER_PERMISSION,
    'android:exported': 'true',
  };
  delete listenerService.$['android:foregroundServiceType'];
  ensureIntentFilterActions(listenerService, [NOTIFICATION_LISTENER_INTENT_ACTION]);

  const receivers = Array.isArray(mainApplication.receiver)
    ? mainApplication.receiver
    : (mainApplication.receiver = []);

  let actionReceiver = receivers.find(
    (entry) => entry?.$?.['android:name'] === ACTION_RECEIVER_NAME
  );
  if (!actionReceiver) {
    actionReceiver = { $: {} };
    receivers.push(actionReceiver);
  }
  actionReceiver.$ = {
    ...(actionReceiver.$ ?? {}),
    'android:name': ACTION_RECEIVER_NAME,
    'android:exported': 'false',
  };
  ensureIntentFilterActions(actionReceiver, [ACTION_CONFIRM, ACTION_DISMISS]);

  return androidManifest;
}

function withNotificationCapture(config) {
  return withAndroidManifest(config, (mod) => {
    addNotificationCaptureToManifest(mod.modResults);
    return mod;
  });
}

withNotificationCapture.NOTIFICATION_LISTENER_SERVICE_NAME = NOTIFICATION_LISTENER_SERVICE_NAME;
withNotificationCapture.ACTION_RECEIVER_NAME = ACTION_RECEIVER_NAME;
withNotificationCapture.BIND_NOTIFICATION_LISTENER_PERMISSION =
  BIND_NOTIFICATION_LISTENER_PERMISSION;
withNotificationCapture.NOTIFICATION_LISTENER_INTENT_ACTION = NOTIFICATION_LISTENER_INTENT_ACTION;
withNotificationCapture.ACTION_CONFIRM = ACTION_CONFIRM;
withNotificationCapture.ACTION_DISMISS = ACTION_DISMISS;
withNotificationCapture.addNotificationCaptureToManifest = addNotificationCaptureToManifest;

module.exports = withNotificationCapture;
