/** @jest-environment node */

import { getConfig } from 'expo/config';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const plugin = require('../plugins/withNotificationCapture');

interface ManifestAction {
  $: { 'android:name': string };
}

interface ManifestIntentFilter {
  action?: ManifestAction[];
}

interface ManifestComponentEntry {
  $: Record<string, string>;
  'intent-filter'?: ManifestIntentFilter[];
}

interface AndroidManifestShape {
  manifest: {
    application: {
      $: { 'android:name': string };
      service?: ManifestComponentEntry[];
      receiver?: ManifestComponentEntry[];
    }[];
  };
}

function createBaseManifest(): AndroidManifestShape {
  return {
    manifest: {
      application: [
        {
          $: { 'android:name': '.MainApplication' },
          service: [
            {
              $: {
                'android:name': 'com.existing.KeepService',
                'android:exported': 'false',
              },
            },
          ],
          receiver: [
            {
              $: {
                'android:name': 'com.existing.KeepReceiver',
                'android:exported': 'false',
              },
            },
          ],
        },
      ],
    },
  };
}

describe('withNotificationCapture config plugin', () => {
  it('is registered in app.config.ts plugins', () => {
    const { exp } = getConfig(process.cwd(), { isPublicConfig: true });
    expect(exp.plugins).toContain('./plugins/withNotificationCapture');
  });

  it('registers NotificationListenerService with required permission, exported=true, and no foregroundServiceType', () => {
    const manifest = createBaseManifest();
    plugin.addNotificationCaptureToManifest(manifest);

    const app = manifest.manifest.application[0];
    const listeners = (app.service ?? []).filter(
      (entry) => entry.$['android:name'] === plugin.NOTIFICATION_LISTENER_SERVICE_NAME
    );

    expect(listeners).toHaveLength(1);
    const listener = listeners[0];
    expect(listener.$['android:permission']).toBe(plugin.BIND_NOTIFICATION_LISTENER_PERMISSION);
    expect(listener.$['android:exported']).toBe('true');
    expect(listener.$['android:label']).toBe('@string/app_name');
    expect(listener.$['android:foregroundServiceType']).toBeUndefined();

    const actions = (listener['intent-filter'] ?? []).flatMap((filter) =>
      (filter.action ?? []).map((action) => action.$['android:name'])
    );
    expect(actions).toEqual([plugin.NOTIFICATION_LISTENER_INTENT_ACTION]);
  });

  it('strips stale android:foregroundServiceType from an existing NotificationListenerService entry', () => {
    const manifest = createBaseManifest();
    manifest.manifest.application[0].service!.push({
      $: {
        'android:name': plugin.NOTIFICATION_LISTENER_SERVICE_NAME,
        'android:foregroundServiceType': 'dataSync',
      },
    });

    plugin.addNotificationCaptureToManifest(manifest);

    const listener = manifest.manifest.application[0].service!.find(
      (entry) => entry.$['android:name'] === plugin.NOTIFICATION_LISTENER_SERVICE_NAME
    )!;
    expect(listener.$['android:foregroundServiceType']).toBeUndefined();
    expect(listener.$['android:permission']).toBe(plugin.BIND_NOTIFICATION_LISTENER_PERMISSION);
    expect(listener.$['android:exported']).toBe('true');
  });

  it('registers the non-exported action BroadcastReceiver with confirm and dismiss actions', () => {
    const manifest = createBaseManifest();
    plugin.addNotificationCaptureToManifest(manifest);

    const app = manifest.manifest.application[0];
    const receivers = (app.receiver ?? []).filter(
      (entry) => entry.$['android:name'] === plugin.ACTION_RECEIVER_NAME
    );

    expect(receivers).toHaveLength(1);
    expect(receivers[0].$['android:exported']).toBe('false');

    const actions = (receivers[0]['intent-filter'] ?? []).flatMap((filter) =>
      (filter.action ?? []).map((action) => action.$['android:name'])
    );
    expect(actions).toEqual([plugin.ACTION_CONFIRM, plugin.ACTION_DISMISS]);
  });

  it('is idempotent across repeated runs and preserves unrelated services and receivers', () => {
    const manifest = createBaseManifest();

    plugin.addNotificationCaptureToManifest(manifest);
    plugin.addNotificationCaptureToManifest(manifest);
    plugin.addNotificationCaptureToManifest(manifest);

    const app = manifest.manifest.application[0];
    expect(app.service).toHaveLength(2);
    expect(app.receiver).toHaveLength(2);

    expect(app.service!.map((s) => s.$['android:name'])).toEqual([
      'com.existing.KeepService',
      plugin.NOTIFICATION_LISTENER_SERVICE_NAME,
    ]);
    expect(app.receiver!.map((r) => r.$['android:name'])).toEqual([
      'com.existing.KeepReceiver',
      plugin.ACTION_RECEIVER_NAME,
    ]);

    const listener = app.service![1];
    expect(listener['intent-filter']).toHaveLength(1);
    expect(listener['intent-filter']![0].action).toHaveLength(1);

    const receiver = app.receiver![1];
    expect(receiver['intent-filter']).toHaveLength(1);
    expect(receiver['intent-filter']![0].action).toHaveLength(2);
  });
});
