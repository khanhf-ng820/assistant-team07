import {
  V1_ALLOWED_NOTIFICATION_PACKAGES,
  clearNotificationCaptureNativeState,
  createNotificationCaptureBridge,
  dismissNotificationCaptureTrayDraft,
  getNotificationCaptureConfig,
  getNotificationCaptureTrayDrafts,
  getPostNotificationsStatus,
  isNotificationAccessGranted,
  isNotificationCaptureModuleAvailable,
  normalizeNotificationCaptureApiBaseUrl,
  openNotificationAccessSettings,
  requestNotificationListenerRebind,
  requestPostNotificationsPermission,
  sanitizeEnabledNotificationPackages,
  syncNotificationCaptureConfig,
  type CarentaNotificationCaptureNativeModule,
  type NativeNotificationCaptureDraft,
} from '../modules/notification-capture/src';

const SAMPLE_DRAFT: NativeNotificationCaptureDraft = {
  draftId: 'notif-momo-1234567890abcdef',
  sourceId: 'momo',
  sourceLabel: 'MoMo',
  packageName: 'com.mservice.momotransfer',
  kind: 'expense',
  amount: 45000,
  category: 'food',
  categoryLabel: 'Ăn uống',
  note: 'Highlands Coffee',
  date: '2026-12-29',
  time: '09:30',
  postTime: 1798511400000,
  capturedAtMs: 1798511400000,
  idempotency_key: 'notif-momo-1234567890abcdef',
};

function createMockNativeModule(): jest.Mocked<CarentaNotificationCaptureNativeModule> {
  return {
    isNotificationAccessGranted: jest.fn(async () => true),
    openNotificationAccessSettings: jest.fn(async () => true),
    getPostNotificationsStatus: jest.fn(async () => 'granted' as const),
    requestPostNotificationsPermission: jest.fn(async () => 'granted' as const),
    syncConfiguration: jest.fn(async (input) => input),
    getConfiguration: jest.fn(async () => ({
      enabled: true,
      signedIn: true,
      enabledPackages: ['com.mservice.momotransfer'],
      apiBaseUrl: 'https://api.carenta.example',
    })),
    requestListenerRebind: jest.fn(async () => true),
    getTrayDrafts: jest.fn(async () => [SAMPLE_DRAFT]),
    dismissTrayDraft: jest.fn(async (_draftId: string) => true),
    clearNativeState: jest.fn(async () => true),
  };
}

describe('notification-capture JS bridge', () => {
  it('sanitizes enabled packages strictly to the 7 v1 allowlisted sources', () => {
    expect(V1_ALLOWED_NOTIFICATION_PACKAGES).toHaveLength(7);
    expect(
      sanitizeEnabledNotificationPackages([
        ' com.mservice.momotransfer ',
        'com.mservice.momotransfer',
        'com.VCB',
        'com.evil.wallet',
        '',
      ])
    ).toEqual(['com.mservice.momotransfer', 'com.VCB']);
  });

  it('normalizes valid http/https API base URLs and rejects invalid schemes', () => {
    expect(normalizeNotificationCaptureApiBaseUrl('  https://api.carenta.example/// ')).toBe(
      'https://api.carenta.example'
    );
    expect(normalizeNotificationCaptureApiBaseUrl('http://10.0.2.2:8000/')).toBe(
      'http://10.0.2.2:8000'
    );
    expect(normalizeNotificationCaptureApiBaseUrl('http://carenta-api:8000/')).toBe(
      'http://carenta-api:8000'
    );
    expect(normalizeNotificationCaptureApiBaseUrl('http://carenta_api:8000')).toBeNull();
    expect(normalizeNotificationCaptureApiBaseUrl('ftp://api.carenta.example')).toBeNull();
    expect(normalizeNotificationCaptureApiBaseUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeNotificationCaptureApiBaseUrl('   ')).toBeNull();
    expect(normalizeNotificationCaptureApiBaseUrl(null)).toBeNull();
  });

  it('degrades cleanly on iOS without calling any native module', async () => {
    const getNativeModule = jest.fn(() => createMockNativeModule());
    const bridge = createNotificationCaptureBridge({
      platformOS: 'ios',
      getNativeModule,
    });

    expect(bridge.isModuleAvailable()).toBe(false);
    await expect(bridge.isNotificationAccessGranted()).resolves.toBe(false);
    await expect(bridge.openNotificationAccessSettings()).resolves.toBe(false);
    await expect(bridge.getPostNotificationsStatus()).resolves.toBe('unavailable');
    await expect(bridge.requestPostNotificationsPermission()).resolves.toBe('unavailable');
    await expect(
      bridge.syncConfiguration({
        enabled: true,
        signedIn: true,
        enabledPackages: ['com.mservice.momotransfer', 'com.other.app'],
        apiBaseUrl: 'https://api.carenta.example/',
      })
    ).resolves.toEqual({
      enabled: true,
      signedIn: true,
      enabledPackages: ['com.mservice.momotransfer'],
      apiBaseUrl: 'https://api.carenta.example',
    });
    await expect(bridge.getConfiguration()).resolves.toBeNull();
    await expect(bridge.requestListenerRebind()).resolves.toBe(false);
    await expect(bridge.getTrayDrafts()).resolves.toEqual([]);
    await expect(bridge.dismissTrayDraft(SAMPLE_DRAFT.draftId)).resolves.toBe(false);
    await expect(bridge.clearNativeState()).resolves.toBe(false);
    expect(getNativeModule).not.toHaveBeenCalled();
  });

  it('degrades cleanly on Android when the native module is absent (Expo Go / Jest)', async () => {
    const bridge = createNotificationCaptureBridge({
      platformOS: 'android',
      getNativeModule: () => null,
    });

    expect(bridge.isModuleAvailable()).toBe(false);
    await expect(bridge.isNotificationAccessGranted()).resolves.toBe(false);
    await expect(bridge.openNotificationAccessSettings()).resolves.toBe(false);
    await expect(bridge.getPostNotificationsStatus()).resolves.toBe('unavailable');
    await expect(bridge.requestPostNotificationsPermission()).resolves.toBe('unavailable');
    await expect(bridge.getConfiguration()).resolves.toBeNull();
    await expect(bridge.requestListenerRebind()).resolves.toBe(false);
    await expect(bridge.getTrayDrafts()).resolves.toEqual([]);
    await expect(bridge.dismissTrayDraft(SAMPLE_DRAFT.draftId)).resolves.toBe(false);
    await expect(bridge.clearNativeState()).resolves.toBe(false);
  });

  it('forwards sanitized config and method calls to the native module on Android', async () => {
    const nativeMod = createMockNativeModule();
    const bridge = createNotificationCaptureBridge({
      platformOS: 'android',
      getNativeModule: () => nativeMod,
    });

    expect(bridge.isModuleAvailable()).toBe(true);
    await expect(bridge.isNotificationAccessGranted()).resolves.toBe(true);
    await expect(bridge.openNotificationAccessSettings()).resolves.toBe(true);
    await expect(bridge.getPostNotificationsStatus()).resolves.toBe('granted');
    await expect(bridge.requestPostNotificationsPermission()).resolves.toBe('granted');

    await expect(
      bridge.syncConfiguration({
        enabled: true,
        signedIn: true,
        enabledPackages: ['com.mservice.momotransfer', 'com.untrusted.bank'],
        apiBaseUrl: 'https://api.carenta.example/',
      })
    ).resolves.toEqual({
      enabled: true,
      signedIn: true,
      enabledPackages: ['com.mservice.momotransfer'],
      apiBaseUrl: 'https://api.carenta.example',
    });

    expect(nativeMod.syncConfiguration).toHaveBeenCalledWith({
      enabled: true,
      signedIn: true,
      enabledPackages: ['com.mservice.momotransfer'],
      apiBaseUrl: 'https://api.carenta.example',
    });

    await expect(bridge.getConfiguration()).resolves.toEqual({
      enabled: true,
      signedIn: true,
      enabledPackages: ['com.mservice.momotransfer'],
      apiBaseUrl: 'https://api.carenta.example',
    });
    await expect(bridge.requestListenerRebind()).resolves.toBe(true);
    await expect(bridge.getTrayDrafts()).resolves.toEqual([SAMPLE_DRAFT]);
    await expect(bridge.dismissTrayDraft(`  ${SAMPLE_DRAFT.draftId}  `)).resolves.toBe(true);
    expect(nativeMod.dismissTrayDraft).toHaveBeenCalledWith(SAMPLE_DRAFT.draftId);
    await expect(bridge.dismissTrayDraft('   ')).resolves.toBe(false);
    await expect(bridge.clearNativeState()).resolves.toBe(true);
  });

  it('default exported singleton degrades cleanly in Jest without crashing', async () => {
    expect(isNotificationCaptureModuleAvailable()).toBe(false);
    await expect(isNotificationAccessGranted()).resolves.toBe(false);
    await expect(openNotificationAccessSettings()).resolves.toBe(false);
    await expect(getPostNotificationsStatus()).resolves.toBe('unavailable');
    await expect(requestPostNotificationsPermission()).resolves.toBe('unavailable');
    await expect(
      syncNotificationCaptureConfig({
        enabled: false,
        signedIn: false,
        enabledPackages: [],
        apiBaseUrl: null,
      })
    ).resolves.toEqual({
      enabled: false,
      signedIn: false,
      enabledPackages: [],
      apiBaseUrl: null,
    });
    await expect(getNotificationCaptureConfig()).resolves.toBeNull();
    await expect(requestNotificationListenerRebind()).resolves.toBe(false);
    await expect(getNotificationCaptureTrayDrafts()).resolves.toEqual([]);
    await expect(dismissNotificationCaptureTrayDraft(SAMPLE_DRAFT.draftId)).resolves.toBe(false);
    await expect(clearNotificationCaptureNativeState()).resolves.toBe(false);
  });
});
