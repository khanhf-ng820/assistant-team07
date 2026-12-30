import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

export type PostNotificationsPermissionStatus = 'granted' | 'denied' | 'unavailable';

export interface NotificationCaptureBridgeConfigInput {
  enabled: boolean;
  signedIn: boolean;
  enabledPackages: readonly string[];
  apiBaseUrl: string | null;
}

export interface NotificationCaptureBridgeConfig {
  enabled: boolean;
  signedIn: boolean;
  enabledPackages: string[];
  apiBaseUrl: string | null;
}

export interface NativeNotificationCaptureDraft {
  draftId: string;
  sourceId: string;
  sourceLabel: string;
  packageName: string;
  kind: 'expense';
  amount: number;
  category: string;
  categoryLabel: string;
  note: string;
  date: string;
  time: string;
  postTime: number;
  capturedAtMs: number;
  idempotency_key: string;
}

export interface CarentaNotificationCaptureNativeModule {
  isNotificationAccessGranted(): Promise<boolean>;
  openNotificationAccessSettings(): Promise<boolean>;
  getPostNotificationsStatus(): Promise<PostNotificationsPermissionStatus>;
  requestPostNotificationsPermission(): Promise<PostNotificationsPermissionStatus>;
  syncConfiguration(input: NotificationCaptureBridgeConfig): Promise<NotificationCaptureBridgeConfig>;
  getConfiguration(): Promise<NotificationCaptureBridgeConfig | null>;
  requestListenerRebind(): Promise<boolean>;
  getTrayDrafts(): Promise<NativeNotificationCaptureDraft[]>;
  dismissTrayDraft(draftId: string): Promise<boolean>;
  clearNativeState(): Promise<boolean>;
  /** Missing in development builds made before #222. */
  setLargeAmountThreshold?(amountVnd: number): Promise<boolean>;
}

/**
 * Verified v1 retail Android package allowlist for MoMo and 6 Vietnamese banks.
 * Must stay aligned with NotificationCaptureConstants.V1_ALLOWED_PACKAGES in Kotlin
 * and src/notifications/capture/sources.ts (#208).
 */
export const V1_ALLOWED_NOTIFICATION_PACKAGES: readonly string[] = [
  'com.mservice.momotransfer',
  'com.VCB',
  'vn.com.techcombank.bb.app',
  'com.mbmobile',
  'com.vnpay.bidv',
  'com.vnpay.vpbankonline',
  'mobile.acb.com.vn',
];

const V1_ALLOWED_PACKAGE_SET = new Set(V1_ALLOWED_NOTIFICATION_PACKAGES);

/** Trims, deduplicates, and restricts enabled packages strictly to the v1 allowlist. */
export function sanitizeEnabledNotificationPackages(packages: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const pkg of packages) {
    const trimmed = pkg.trim();
    if (trimmed.length > 0 && V1_ALLOWED_PACKAGE_SET.has(trimmed) && !seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
    }
  }
  return result;
}

/**
 * Trims and strips trailing slashes from the API base URL.
 * Requires an `http://` or `https://` scheme and a non-empty host without underscores
 * (matching Java's `URI.host` parser); otherwise returns null.
 */
export function normalizeNotificationCaptureApiBaseUrl(rawUrl: string | null): string | null {
  if (!rawUrl) {
    return null;
  }
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (
      (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
      !parsed.hostname ||
      parsed.hostname.includes('_')
    ) {
      return null;
    }
    return trimmed;
  } catch {
    return null;
  }
}

function normalizeConfig(
  input: NotificationCaptureBridgeConfigInput
): NotificationCaptureBridgeConfig {
  return {
    enabled: Boolean(input.enabled),
    signedIn: Boolean(input.signedIn),
    enabledPackages: sanitizeEnabledNotificationPackages(input.enabledPackages),
    apiBaseUrl: normalizeNotificationCaptureApiBaseUrl(input.apiBaseUrl),
  };
}

export interface NotificationCaptureBridgeDependencies {
  platformOS: string;
  getNativeModule: () => CarentaNotificationCaptureNativeModule | null;
}

export interface NotificationCaptureBridge {
  isModuleAvailable(): boolean;
  isNotificationAccessGranted(): Promise<boolean>;
  openNotificationAccessSettings(): Promise<boolean>;
  getPostNotificationsStatus(): Promise<PostNotificationsPermissionStatus>;
  requestPostNotificationsPermission(): Promise<PostNotificationsPermissionStatus>;
  syncConfiguration(
    input: NotificationCaptureBridgeConfigInput
  ): Promise<NotificationCaptureBridgeConfig>;
  getConfiguration(): Promise<NotificationCaptureBridgeConfig | null>;
  requestListenerRebind(): Promise<boolean>;
  getTrayDrafts(): Promise<NativeNotificationCaptureDraft[]>;
  dismissTrayDraft(draftId: string): Promise<boolean>;
  clearNativeState(): Promise<boolean>;
}

/**
 * Creates a typed Notification Capture bridge that degrades cleanly on iOS, web,
 * Expo Go, Jest, or any runtime where the local Android native module is absent.
 */
export function createNotificationCaptureBridge(
  deps: NotificationCaptureBridgeDependencies
): NotificationCaptureBridge {
  const resolveModule = (): CarentaNotificationCaptureNativeModule | null => {
    if (deps.platformOS !== 'android') {
      return null;
    }
    try {
      return deps.getNativeModule();
    } catch {
      return null;
    }
  };

  return {
    isModuleAvailable(): boolean {
      return resolveModule() !== null;
    },

    async isNotificationAccessGranted(): Promise<boolean> {
      const mod = resolveModule();
      if (!mod) {
        return false;
      }
      return Boolean(await mod.isNotificationAccessGranted());
    },

    async openNotificationAccessSettings(): Promise<boolean> {
      const mod = resolveModule();
      if (!mod) {
        return false;
      }
      return Boolean(await mod.openNotificationAccessSettings());
    },

    async getPostNotificationsStatus(): Promise<PostNotificationsPermissionStatus> {
      const mod = resolveModule();
      if (!mod) {
        return 'unavailable';
      }
      return mod.getPostNotificationsStatus();
    },

    async requestPostNotificationsPermission(): Promise<PostNotificationsPermissionStatus> {
      const mod = resolveModule();
      if (!mod) {
        return 'unavailable';
      }
      return mod.requestPostNotificationsPermission();
    },

    async syncConfiguration(
      input: NotificationCaptureBridgeConfigInput
    ): Promise<NotificationCaptureBridgeConfig> {
      const normalized = normalizeConfig(input);
      const mod = resolveModule();
      if (!mod) {
        return normalized;
      }
      return mod.syncConfiguration(normalized);
    },

    async getConfiguration(): Promise<NotificationCaptureBridgeConfig | null> {
      const mod = resolveModule();
      if (!mod) {
        return null;
      }
      const config = await mod.getConfiguration();
      if (!config) {
        return null;
      }
      return normalizeConfig(config);
    },

    async requestListenerRebind(): Promise<boolean> {
      const mod = resolveModule();
      if (!mod) {
        return false;
      }
      return Boolean(await mod.requestListenerRebind());
    },

    async getTrayDrafts(): Promise<NativeNotificationCaptureDraft[]> {
      const mod = resolveModule();
      if (!mod) {
        return [];
      }
      const drafts = await mod.getTrayDrafts();
      return Array.isArray(drafts) ? drafts : [];
    },

    async dismissTrayDraft(draftId: string): Promise<boolean> {
      const trimmed = draftId.trim();
      if (!trimmed) {
        return false;
      }
      const mod = resolveModule();
      if (!mod) {
        return false;
      }
      return Boolean(await mod.dismissTrayDraft(trimmed));
    },

    async clearNativeState(): Promise<boolean> {
      const mod = resolveModule();
      if (!mod) {
        return false;
      }
      return Boolean(await mod.clearNativeState());
    },
  };
}

const defaultBridge = createNotificationCaptureBridge({
  platformOS: Platform.OS,
  getNativeModule: () =>
    requireOptionalNativeModule<CarentaNotificationCaptureNativeModule>(
      'CarentaNotificationCapture'
    ),
});

export function isNotificationCaptureModuleAvailable(): boolean {
  return defaultBridge.isModuleAvailable();
}

export function isNotificationAccessGranted(): Promise<boolean> {
  return defaultBridge.isNotificationAccessGranted();
}

export function openNotificationAccessSettings(): Promise<boolean> {
  return defaultBridge.openNotificationAccessSettings();
}

export function getPostNotificationsStatus(): Promise<PostNotificationsPermissionStatus> {
  return defaultBridge.getPostNotificationsStatus();
}

export function requestPostNotificationsPermission(): Promise<PostNotificationsPermissionStatus> {
  return defaultBridge.requestPostNotificationsPermission();
}

export function syncNotificationCaptureConfig(
  input: NotificationCaptureBridgeConfigInput
): Promise<NotificationCaptureBridgeConfig> {
  return defaultBridge.syncConfiguration(input);
}

export function getNotificationCaptureConfig(): Promise<NotificationCaptureBridgeConfig | null> {
  return defaultBridge.getConfiguration();
}

export function requestNotificationListenerRebind(): Promise<boolean> {
  return defaultBridge.requestListenerRebind();
}

export function getNotificationCaptureTrayDrafts(): Promise<NativeNotificationCaptureDraft[]> {
  return defaultBridge.getTrayDrafts();
}

export function dismissNotificationCaptureTrayDraft(draftId: string): Promise<boolean> {
  return defaultBridge.dismissTrayDraft(draftId);
}

export function clearNotificationCaptureNativeState(): Promise<boolean> {
  return defaultBridge.clearNativeState();
}

/**
 * Tells the native listener from which amount a payment is unusual for this student (#222), so the
 * confirmation prompt can say so while JavaScript is not running. `null` turns the warning off.
 */
export async function setLargeAmountThreshold(amountVnd: number | null): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  const native = requireOptionalNativeModule<CarentaNotificationCaptureNativeModule>('CarentaNotificationCapture');
  return (await native?.setLargeAmountThreshold?.(amountVnd ?? 0)) ?? false;
}
