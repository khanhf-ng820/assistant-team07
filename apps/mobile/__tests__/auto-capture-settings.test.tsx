import { fireEvent, render, waitFor, within } from '@testing-library/react-native';
import * as Linking from 'expo-linking';
import React from 'react';
import { AppState, type AppStateStatus, Platform, Share, StyleSheet } from 'react-native';
import {
  getNotificationCaptureConfig,
  getPostNotificationsStatus,
  isNotificationAccessGranted,
  isNotificationCaptureModuleAvailable,
  openNotificationAccessSettings,
  requestNotificationListenerRebind,
  requestPostNotificationsPermission,
  syncNotificationCaptureConfig,
} from '../modules/notification-capture/src';
import type {
  ClearVerificationResponse,
  ForwardingAliasResponse,
  PendingCaptureResponse,
} from '../src/api/contracts';
import { AuthProvider } from '../src/auth/AuthContext';
import { ThemeToggleButton } from '../src/components/ThemeToggleButton';
import { ThemeProvider, type ThemeStorage } from '../src/context/ThemeContext';
import { NOTIFICATION_CAPTURE_SOURCES } from '../src/notifications/capture/sources';
import type { CarentaApiClient, CarentaRuntime } from '../src/runtime/carentaRuntime';
import { darkPalette, getComponentColors, lightPalette } from '../src/theme';
import AutoCaptureSettingsScreen from '../app/auto-capture';

jest.mock('../modules/notification-capture/src', () => {
  const actual = jest.requireActual('../modules/notification-capture/src');
  return {
    ...actual,
    isNotificationCaptureModuleAvailable: jest.fn(() => true),
    isNotificationAccessGranted: jest.fn(async () => false),
    openNotificationAccessSettings: jest.fn(async () => true),
    getPostNotificationsStatus: jest.fn(async () => 'granted'),
    requestPostNotificationsPermission: jest.fn(async () => 'granted'),
    syncNotificationCaptureConfig: jest.fn(async (input: unknown) => input),
    getNotificationCaptureConfig: jest.fn(async () => null),
    getNotificationCaptureTrayDrafts: jest.fn(async () => []),
    dismissNotificationCaptureTrayDraft: jest.fn(async () => true),
    requestNotificationListenerRebind: jest.fn(async () => true),
    clearNotificationCaptureNativeState: jest.fn(async () => true),
  };
});

const mockIsModuleAvailable = isNotificationCaptureModuleAvailable as jest.MockedFunction<
  typeof isNotificationCaptureModuleAvailable
>;
const mockIsAccessGranted = isNotificationAccessGranted as jest.MockedFunction<
  typeof isNotificationAccessGranted
>;
const mockOpenAccessSettings = openNotificationAccessSettings as jest.MockedFunction<
  typeof openNotificationAccessSettings
>;
const mockGetPostNotificationsStatus = getPostNotificationsStatus as jest.MockedFunction<
  typeof getPostNotificationsStatus
>;
const mockRequestPostNotificationsPermission =
  requestPostNotificationsPermission as jest.MockedFunction<
    typeof requestPostNotificationsPermission
  >;
const mockSyncConfig = syncNotificationCaptureConfig as jest.MockedFunction<
  typeof syncNotificationCaptureConfig
>;
const mockGetConfig = getNotificationCaptureConfig as jest.MockedFunction<
  typeof getNotificationCaptureConfig
>;
const mockRequestRebind = requestNotificationListenerRebind as jest.MockedFunction<
  typeof requestNotificationListenerRebind
>;

function setPlatformOS(os: 'ios' | 'android') {
  Object.defineProperty(Platform, 'OS', {
    configurable: true,
    get: () => os,
  });
}

const noopThemeStorage: ThemeStorage = {
  getMode: async () => null,
  setMode: async () => {},
};

const mockBack = jest.fn();

jest.mock('expo-router', () => ({
  useFocusEffect: (effect: () => void | (() => void)) =>
    jest.requireActual<typeof import('react')>('react').useEffect(effect, [effect]),
  useRouter: () => ({
    push: jest.fn(),
    back: mockBack,
    replace: jest.fn(),
  }),
}));

function createMockRuntime(
  overrides: Partial<CarentaApiClient>,
  snapshotOverrides?: Partial<{
    status: 'authenticated' | 'local_dev' | 'signed_out' | 'restoring';
    isApiConfigured: boolean;
    apiBaseUrl: string | null;
  }>
): CarentaRuntime {
  const apiClient = overrides as unknown as CarentaApiClient;
  const status = snapshotOverrides?.status ?? 'authenticated';
  const isApiConfigured = snapshotOverrides?.isApiConfigured ?? true;
  const apiBaseUrl =
    snapshotOverrides?.apiBaseUrl !== undefined
      ? snapshotOverrides.apiBaseUrl
      : isApiConfigured
        ? 'https://api.carenta.example'
        : null;
  const snapshot = {
    status,
    student:
      status === 'authenticated'
        ? {
            id: 'student-a',
            email: 'student-a@hcmus.edu.vn',
            role: 'authenticated',
          }
        : null,
    error: null,
    isApiConfigured,
    apiBaseUrl,
    canRetryRestore: false,
  };
  return {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    restore: async () => {},
    signIn: async () => {},
    signOut: async () => {},
    apiClient,
  };
}

describe('Auto-Capture Settings & Gmail verification (#145)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('loads and displays Forwarding Alias, one-tap copy, and 3-step Vietnamese Gmail guide', async () => {
    const shareSpy = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: 'sharedAction', activityType: undefined });
    const getForwardingAlias = jest.fn(
      async (): Promise<ForwardingAliasResponse> => ({
        alias_email: 'carenta-a1b2c3d4e5f60708@ingest.carenta.app',
        created_at: '2026-12-10T10:00:00Z',
        verification: null,
      })
    );

    const runtime = createMockRuntime({ getForwardingAlias });
    const { getByTestId, getByText, queryByTestId } = await render(
      <AuthProvider runtime={runtime}>
        <AutoCaptureSettingsScreen />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('forwarding-alias-value')).toHaveTextContent(
        'carenta-a1b2c3d4e5f60708@ingest.carenta.app'
      );
    });
    expect(queryByTestId('gmail-verification-banner')).toBeNull();
    expect(getByTestId('gmail-guide-step-1')).toBeTruthy();
    expect(getByTestId('gmail-guide-step-2')).toBeTruthy();
    expect(getByTestId('gmail-guide-step-3')).toBeTruthy();

    await fireEvent.press(getByTestId('copy-forwarding-alias-button'));
    await waitFor(() => {
      expect(shareSpy).toHaveBeenCalledWith({
        message: 'carenta-a1b2c3d4e5f60708@ingest.carenta.app',
      });
      expect(getByText('Đã sao chép')).toBeTruthy();
    });
  });

  it('displays Gmail verification banner with link/code, clears on dismiss, and resets on regenerate', async () => {
    const openUrlSpy = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    const getForwardingAlias = jest.fn(
      async (): Promise<ForwardingAliasResponse> => ({
        alias_email: 'carenta-1111222233334444@ingest.carenta.app',
        created_at: '2026-12-10T10:00:00Z',
        verification: {
          code: '48291034',
          link: 'https://mail-settings.google.com/mail/vf-abc123',
          received_at: '2026-12-10T10:02:00Z',
        },
      })
    );
    const clearForwardingVerification = jest.fn(
      async (): Promise<ClearVerificationResponse> => ({
        cleared: true,
        alias_email: 'carenta-1111222233334444@ingest.carenta.app',
      })
    );
    const regenerateForwardingAlias = jest.fn(
      async (): Promise<ForwardingAliasResponse> => ({
        alias_email: 'carenta-9999888877776666@ingest.carenta.app',
        created_at: '2026-12-10T10:05:00Z',
        verification: null,
      })
    );

    const runtime = createMockRuntime({
      getForwardingAlias,
      clearForwardingVerification,
      regenerateForwardingAlias,
    });

    const { getByTestId, queryByTestId } = await render(
      <AuthProvider runtime={runtime}>
        <AutoCaptureSettingsScreen />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('gmail-verification-banner')).toBeTruthy();
    });
    expect(getByTestId('gmail-verification-code')).toHaveTextContent('48291034');

    await fireEvent.press(getByTestId('open-gmail-verification-link'));
    expect(openUrlSpy).toHaveBeenCalledWith(
      'https://mail-settings.google.com/mail/vf-abc123'
    );

    await fireEvent.press(getByTestId('clear-gmail-verification-button'));
    await waitFor(() => {
      expect(clearForwardingVerification).toHaveBeenCalledTimes(1);
      expect(queryByTestId('gmail-verification-banner')).toBeNull();
    });

    await fireEvent.press(getByTestId('regenerate-forwarding-alias-button'));
    await waitFor(() => {
      expect(regenerateForwardingAlias).toHaveBeenCalledTimes(1);
      expect(getByTestId('forwarding-alias-value')).toHaveTextContent(
        'carenta-9999888877776666@ingest.carenta.app'
      );
    });
  });

  it('triggers sample test order ("Gửi đơn mẫu test") and shows Pending Capture confirmation', async () => {
    const getForwardingAlias = jest.fn(
      async (): Promise<ForwardingAliasResponse> => ({
        alias_email: 'carenta-a1b2c3d4e5f60708@ingest.carenta.app',
        created_at: '2026-12-10T10:00:00Z',
        verification: null,
      })
    );
    const triggerSampleTestOrder = jest.fn(
      async (): Promise<PendingCaptureResponse> => ({
        id: 'pc-sample-1',
        source: 'sample_test',
        platform: 'shopee_vn',
        external_order_id: 'TESTABCDEF12',
        merchant: 'Shopee',
        order_date: '2026-12-10',
        total_paid: 135000,
        shipping_fee: 15000,
        discount_total: 10000,
        payment_method: 'shopeepay',
        needs_review: false,
        review_reason: null,
        status: 'pending',
        order_items: [
          {
            id: 'oi-1',
            name: 'Sổ tay ghi chép A5',
            quantity: 1,
            unit_price: 45000,
            line_total: 45000,
            item_category: 'study',
          },
        ],
        created_at: '2026-12-10T10:05:00Z',
      })
    );

    const runtime = createMockRuntime({
      getForwardingAlias,
      triggerSampleTestOrder,
    });
    const { getByTestId } = await render(
      <AuthProvider runtime={runtime}>
        <AutoCaptureSettingsScreen />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('send-sample-test-order-button')).toBeTruthy();
    });

    await fireEvent.press(getByTestId('send-sample-test-order-button'));
    await waitFor(() => {
      expect(triggerSampleTestOrder).toHaveBeenCalledTimes(1);
      expect(getByTestId('sample-test-order-result')).toHaveTextContent(/135\.000/);
    });
  });

  it('themes all surfaces, badges, inputs, and text for dark mode and updates on runtime toggle', async () => {
    const darkColors = getComponentColors(darkPalette);
    const lightColors = getComponentColors(lightPalette);
    let resolveAlias!: (value: ForwardingAliasResponse) => void;
    const aliasPromise = new Promise<ForwardingAliasResponse>((resolve) => {
      resolveAlias = resolve;
    });
    const getForwardingAlias = jest.fn(() => aliasPromise);
    const runtime = createMockRuntime({ getForwardingAlias });

    const { getByTestId, getByText, getByLabelText } = await render(
      <ThemeProvider initialMode="dark" storage={noopThemeStorage}>
        <AuthProvider runtime={runtime}>
          <ThemeToggleButton />
          <AutoCaptureSettingsScreen />
        </AuthProvider>
      </ThemeProvider>
    );

    expect(getByTestId('auto-capture-loading-indicator').props.color).toBe(darkColors.primary);

    resolveAlias({
      alias_email: 'carenta-a1b2c3d4e5f60708@ingest.carenta.app',
      created_at: '2026-12-10T10:00:00Z',
      verification: {
        code: '48291034',
        link: 'https://mail-settings.google.com/mail/vf-abc123',
        received_at: '2026-12-10T10:02:00Z',
      },
    });

    await waitFor(() => {
      expect(getByTestId('forwarding-alias-value')).toBeTruthy();
      expect(getByTestId('gmail-verification-banner')).toBeTruthy();
    });

    expect(StyleSheet.flatten(getByTestId('auto-capture-safe-area').props.style).backgroundColor).toBe(
      darkColors.background
    );
    expect(StyleSheet.flatten(getByTestId('auto-capture-header').props.style)).toMatchObject({
      backgroundColor: darkColors.surface,
      borderBottomColor: darkColors.borderSubtle,
    });
    expect(StyleSheet.flatten(getByText('Tự động ghi nhận đơn Shopee').props.style).color).toBe(
      darkColors.text
    );
    expect(getByLabelText('Quay lại')).toBeTruthy();
    expect(StyleSheet.flatten(getByTestId('gmail-verification-banner').props.style)).toMatchObject({
      backgroundColor: darkColors.infoSoft,
      borderColor: darkColors.primary,
    });
    expect(StyleSheet.flatten(getByTestId('gmail-verification-code-box').props.style)).toMatchObject({
      backgroundColor: darkColors.surface,
      borderColor: darkColors.border,
    });
    expect(StyleSheet.flatten(getByTestId('gmail-verification-code').props.style).color).toBe(
      darkColors.primary
    );
    expect(StyleSheet.flatten(getByTestId('forwarding-alias-box').props.style)).toMatchObject({
      backgroundColor: darkColors.surfaceSubtle,
      borderColor: darkColors.border,
    });
    expect(StyleSheet.flatten(getByTestId('forwarding-alias-value').props.style).color).toBe(
      darkColors.text
    );
    expect(StyleSheet.flatten(getByText('Địa chỉ chuyển tiếp riêng tư').props.style).color).toBe(
      darkColors.text
    );
    expect(
      StyleSheet.flatten(getByTestId('gmail-guide-step-1-badge').props.style).backgroundColor
    ).toBe(darkColors.primary);
    expect(StyleSheet.flatten(getByText('1').props.style).color).toBe(darkPalette.onPrimary);
    expect(
      StyleSheet.flatten(getByText('Thêm địa chỉ chuyển tiếp trong Gmail').props.style).color
    ).toBe(darkColors.text);
    expect(
      StyleSheet.flatten(
        getByText(
          'Mở Gmail trên web → Cài đặt → Chuyển tiếp và POP/IMAP → Thêm địa chỉ chuyển tiếp và dán địa chỉ ở trên.'
        ).props.style
      ).color
    ).toBe(darkColors.muted);
    expect(StyleSheet.flatten(getByText('Kiểm tra email xác nhận Gmail').props.style).color).toBe(
      darkColors.primary
    );

    await fireEvent.press(getByTestId('theme-toggle-button'));

    expect(StyleSheet.flatten(getByTestId('auto-capture-safe-area').props.style).backgroundColor).toBe(
      lightColors.background
    );
    expect(StyleSheet.flatten(getByTestId('auto-capture-header').props.style)).toMatchObject({
      backgroundColor: lightColors.surface,
      borderBottomColor: lightColors.borderSubtle,
    });
    expect(StyleSheet.flatten(getByText('Tự động ghi nhận đơn Shopee').props.style).color).toBe(
      lightColors.text
    );
    expect(StyleSheet.flatten(getByTestId('gmail-verification-banner').props.style)).toMatchObject({
      backgroundColor: lightColors.infoSoft,
      borderColor: lightColors.primary,
    });
    expect(StyleSheet.flatten(getByTestId('forwarding-alias-box').props.style)).toMatchObject({
      backgroundColor: lightColors.surfaceSubtle,
      borderColor: lightColors.border,
    });
    expect(StyleSheet.flatten(getByText('1').props.style).color).toBe(lightPalette.onPrimary);
  });

  it('constrains header title, alias box, action buttons, and guide steps to avoid narrow-viewport overflow', async () => {
    const getForwardingAlias = jest.fn(
      async (): Promise<ForwardingAliasResponse> => ({
        alias_email: 'carenta-a1b2c3d4e5f60708999900001111@ingest.carenta.app',
        created_at: '2026-12-10T10:00:00Z',
        verification: null,
      })
    );
    const runtime = createMockRuntime({ getForwardingAlias });

    const { getByTestId, getByText } = await render(
      <ThemeProvider initialMode="dark" storage={noopThemeStorage}>
        <AuthProvider runtime={runtime}>
          <AutoCaptureSettingsScreen />
        </AuthProvider>
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(getByTestId('forwarding-alias-value')).toBeTruthy();
    });

    const headerTitle = getByText('Tự động ghi nhận đơn Shopee');
    const headerTitleStyle = StyleSheet.flatten(headerTitle.props.style);
    expect(headerTitleStyle).toMatchObject({
      flex: 1,
      flexShrink: 1,
      minWidth: 0,
      textAlign: 'center',
    });
    expect(headerTitleStyle.fontSize).toBeLessThanOrEqual(18);
    expect(headerTitle.props.numberOfLines).toBe(2);
    expect(headerTitle.props.ellipsizeMode).toBe('tail');

    expect(StyleSheet.flatten(getByTestId('auto-capture-back-button').props.style).flexShrink).toBe(0);
    expect(StyleSheet.flatten(getByTestId('forwarding-alias-box').props.style).minWidth).toBe(0);
    expect(StyleSheet.flatten(getByTestId('forwarding-alias-value').props.style).flexShrink).toBe(1);
    expect(StyleSheet.flatten(getByTestId('auto-capture-action-row').props.style)).toMatchObject({
      flexDirection: 'row',
      flexWrap: 'wrap',
    });
    expect(
      StyleSheet.flatten(getByTestId('gmail-guide-step-1-badge').props.style).flexShrink
    ).toBe(0);
    expect(StyleSheet.flatten(getByTestId('gmail-guide-step-1-body').props.style)).toMatchObject({
      flex: 1,
      minWidth: 0,
    });
  });
});

describe('Notification Capture settings UI & gates (#211)', () => {
  const originalPlatformDescriptor = Object.getOwnPropertyDescriptor(Platform, 'OS');
  const getForwardingAlias = jest.fn(
    async (): Promise<ForwardingAliasResponse> => ({
      alias_email: 'carenta-a1b2c3d4e5f60708@ingest.carenta.app',
      created_at: '2026-12-10T10:00:00Z',
      verification: null,
    })
  );

  beforeEach(() => {
    jest.clearAllMocks();
    mockIsModuleAvailable.mockReturnValue(true);
    mockIsAccessGranted.mockResolvedValue(false);
    mockOpenAccessSettings.mockResolvedValue(true);
    mockGetPostNotificationsStatus.mockResolvedValue('granted');
    mockRequestPostNotificationsPermission.mockResolvedValue('granted');
    mockGetConfig.mockResolvedValue(null);
    mockSyncConfig.mockImplementation(async (input) => ({
      enabled: Boolean(input.enabled),
      signedIn: Boolean(input.signedIn),
      enabledPackages: [...input.enabledPackages],
      apiBaseUrl: input.apiBaseUrl,
    }));
    mockRequestRebind.mockResolvedValue(true);
    setPlatformOS('android');
  });

  afterEach(() => {
    if (originalPlatformDescriptor) {
      Object.defineProperty(Platform, 'OS', originalPlatformDescriptor);
    }
  });

  it('hides Android controls and shows an Android-only notice on iOS', async () => {
    setPlatformOS('ios');
    const runtime = createMockRuntime({ getForwardingAlias });

    const { getByTestId, queryByTestId } = await render(
      <AuthProvider runtime={runtime}>
        <AutoCaptureSettingsScreen />
      </AuthProvider>
    );

    expect(getByTestId('notification-capture-section')).toBeTruthy();
    expect(getByTestId('notification-capture-ios-notice')).toBeTruthy();
    expect(queryByTestId('notification-capture-master-toggle')).toBeNull();
    expect(queryByTestId('notification-source-toggle-momo')).toBeNull();
    expect(queryByTestId('restricted-settings-guidance')).toBeNull();
    expect(queryByTestId('battery-optimization-guidance')).toBeNull();
    expect(mockIsAccessGranted).not.toHaveBeenCalled();
  });

  it('disables controls with explanatory note in Local Dev Mode or when FastAPI server is unconfigured', async () => {
    const runtime = createMockRuntime(
      { getForwardingAlias },
      { status: 'local_dev', isApiConfigured: false, apiBaseUrl: null }
    );

    const { getByTestId, queryByTestId } = await render(
      <AuthProvider runtime={runtime}>
        <AutoCaptureSettingsScreen />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('notification-capture-local-dev-notice')).toBeTruthy();
    });

    const masterToggle = getByTestId('notification-capture-master-toggle');
    expect(masterToggle.props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(masterToggle);
    expect(queryByTestId('notification-capture-disclosure-modal')).toBeNull();
    expect(mockOpenAccessSettings).not.toHaveBeenCalled();
    expect(mockSyncConfig).not.toHaveBeenCalled();

    const momoToggle = getByTestId('notification-source-toggle-momo');
    expect(momoToggle.props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(momoToggle);
    expect(mockSyncConfig).not.toHaveBeenCalled();
  });

  it('gates Notification Access settings behind Prominent Disclosure modal when access is not granted', async () => {
    mockIsAccessGranted.mockResolvedValue(false);
    const runtime = createMockRuntime({ getForwardingAlias });

    const { getByTestId, queryByTestId } = await render(
      <AuthProvider runtime={runtime}>
        <AutoCaptureSettingsScreen />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('notification-access-status')).toHaveTextContent('Chưa cấp quyền');
    });

    await fireEvent.press(getByTestId('notification-capture-master-toggle'));
    const disclosureModal = getByTestId('notification-capture-disclosure-modal');
    expect(disclosureModal).toBeTruthy();
    expect(within(disclosureModal).getByText(/chỉ ở trên thiết bị/i)).toBeTruthy();
    expect(within(disclosureModal).getByText(/sau khi bạn xác nhận/i)).toBeTruthy();
    expect(mockOpenAccessSettings).not.toHaveBeenCalled();

    // Declining closes modal without opening Android settings
    await fireEvent.press(getByTestId('notification-capture-disclosure-decline'));
    await waitFor(() => {
      expect(queryByTestId('notification-capture-disclosure-modal')).toBeNull();
    });
    expect(mockOpenAccessSettings).not.toHaveBeenCalled();

    // Accepting opens Android Notification Access settings
    await fireEvent.press(getByTestId('notification-capture-master-toggle'));
    expect(getByTestId('notification-capture-disclosure-modal')).toBeTruthy();
    await fireEvent.press(getByTestId('notification-capture-disclosure-accept'));

    await waitFor(() => {
      expect(mockOpenAccessSettings).toHaveBeenCalledTimes(1);
    });
    expect(queryByTestId('notification-capture-disclosure-modal')).toBeNull();
    expect(mockSyncConfig).not.toHaveBeenCalled();
  });

  it('enables directly, syncs config, and rebinds listener when Notification Access is already granted', async () => {
    mockIsAccessGranted.mockResolvedValue(true);
    const runtime = createMockRuntime({ getForwardingAlias });

    const { getByTestId, queryByTestId } = await render(
      <AuthProvider runtime={runtime}>
        <AutoCaptureSettingsScreen />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('notification-access-status')).toHaveTextContent('Đã cấp quyền');
    });

    await fireEvent.press(getByTestId('notification-capture-master-toggle'));

    await waitFor(() => {
      expect(mockSyncConfig).toHaveBeenCalledWith({
        enabled: true,
        signedIn: true,
        enabledPackages: NOTIFICATION_CAPTURE_SOURCES.map((s) => s.packageName),
        apiBaseUrl: 'https://api.carenta.example',
      });
      expect(mockRequestRebind).toHaveBeenCalledTimes(1);
    });
    expect(queryByTestId('notification-capture-disclosure-modal')).toBeNull();
  });

  it('shows live POST_NOTIFICATIONS status, requests permission, and displays Restricted Settings & OEM battery guidance', async () => {
    mockIsAccessGranted.mockResolvedValue(false);
    mockGetPostNotificationsStatus.mockResolvedValue('denied');
    mockRequestPostNotificationsPermission.mockResolvedValue('granted');
    const runtime = createMockRuntime({ getForwardingAlias });

    const { getByTestId } = await render(
      <AuthProvider runtime={runtime}>
        <AutoCaptureSettingsScreen />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('post-notifications-status')).toHaveTextContent('Chưa cấp quyền');
    });
    expect(getByTestId('restricted-settings-guidance')).toBeTruthy();
    expect(getByTestId('battery-optimization-guidance')).toBeTruthy();

    await fireEvent.press(getByTestId('request-post-notifications-button'));
    await waitFor(() => {
      expect(mockRequestPostNotificationsPermission).toHaveBeenCalledTimes(1);
      expect(getByTestId('post-notifications-status')).toHaveTextContent('Đã cấp quyền');
    });
  });

  it('renders per-app toggles for all 7 v1 sources and syncs changes to the native bridge', async () => {
    mockIsAccessGranted.mockResolvedValue(true);
    mockGetConfig.mockResolvedValue({
      enabled: true,
      signedIn: true,
      enabledPackages: NOTIFICATION_CAPTURE_SOURCES.map((s) => s.packageName),
      apiBaseUrl: 'https://api.carenta.example',
    });
    const runtime = createMockRuntime({ getForwardingAlias });

    const { getByTestId } = await render(
      <AuthProvider runtime={runtime}>
        <AutoCaptureSettingsScreen />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('notification-capture-master-toggle').props.accessibilityState).toMatchObject({
        checked: true,
      });
    });

    for (const source of NOTIFICATION_CAPTURE_SOURCES) {
      expect(getByTestId(`notification-source-toggle-${source.id}`)).toBeTruthy();
    }

    await fireEvent.press(getByTestId('notification-source-toggle-momo'));
    await waitFor(() => {
      expect(mockSyncConfig).toHaveBeenCalledWith({
        enabled: true,
        signedIn: true,
        enabledPackages: NOTIFICATION_CAPTURE_SOURCES.filter((s) => s.id !== 'momo').map(
          (s) => s.packageName
        ),
        apiBaseUrl: 'https://api.carenta.example',
      });
    });
  });

  it('refreshes Notification Access on foreground return and rebinds only when enabled and granted', async () => {
    let appStateListener: ((state: AppStateStatus) => void) | undefined;
    const addEventListenerSpy = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, handler) => {
        appStateListener = handler;
        return { remove: jest.fn() };
      });

    mockIsAccessGranted.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    mockGetConfig.mockResolvedValue({
      enabled: true,
      signedIn: true,
      enabledPackages: ['com.mservice.momotransfer'],
      apiBaseUrl: 'https://api.carenta.example',
    });
    const runtime = createMockRuntime({ getForwardingAlias });

    const { getByTestId } = await render(
      <AuthProvider runtime={runtime}>
        <AutoCaptureSettingsScreen />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('notification-access-status')).toHaveTextContent('Chưa cấp quyền');
    });
    expect(mockRequestRebind).not.toHaveBeenCalled();

    appStateListener?.('background');
    appStateListener?.('active');

    await waitFor(() => {
      expect(getByTestId('notification-access-status')).toHaveTextContent('Đã cấp quyền');
      expect(mockRequestRebind).toHaveBeenCalledTimes(1);
    });

    addEventListenerSpy.mockRestore();
  });

  it('auto-enables capture and rebinds listener when returning from Notification Access settings after disclosure consent', async () => {
    let appStateListener: ((state: AppStateStatus) => void) | undefined;
    const addEventListenerSpy = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, handler) => {
        appStateListener = handler;
        return { remove: jest.fn() };
      });

    mockIsAccessGranted.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const runtime = createMockRuntime({ getForwardingAlias });

    const { getByTestId } = await render(
      <AuthProvider runtime={runtime}>
        <AutoCaptureSettingsScreen />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('notification-access-status')).toHaveTextContent('Chưa cấp quyền');
    });

    await fireEvent.press(getByTestId('notification-capture-master-toggle'));
    await fireEvent.press(getByTestId('notification-capture-disclosure-accept'));

    await waitFor(() => {
      expect(mockOpenAccessSettings).toHaveBeenCalledTimes(1);
    });

    appStateListener?.('background');
    appStateListener?.('active');

    await waitFor(() => {
      expect(getByTestId('notification-access-status')).toHaveTextContent('Đã cấp quyền');
      expect(mockSyncConfig).toHaveBeenCalledWith({
        enabled: true,
        signedIn: true,
        enabledPackages: NOTIFICATION_CAPTURE_SOURCES.map((s) => s.packageName),
        apiBaseUrl: 'https://api.carenta.example',
      });
      expect(mockRequestRebind).toHaveBeenCalledTimes(1);
    });

    addEventListenerSpy.mockRestore();
  });

  it('clears pending disclosure auto-enable if user returns without granting Notification Access', async () => {
    let appStateListener: ((state: AppStateStatus) => void) | undefined;
    const addEventListenerSpy = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, handler) => {
        appStateListener = handler;
        return { remove: jest.fn() };
      });

    mockIsAccessGranted
      .mockResolvedValueOnce(false) // initial mount
      .mockResolvedValueOnce(false) // first foreground return (not granted)
      .mockResolvedValueOnce(true); // later foreground return (granted independently)
    const runtime = createMockRuntime({ getForwardingAlias });

    const { getByTestId } = await render(
      <AuthProvider runtime={runtime}>
        <AutoCaptureSettingsScreen />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('notification-access-status')).toHaveTextContent('Chưa cấp quyền');
    });

    await fireEvent.press(getByTestId('notification-capture-master-toggle'));
    await fireEvent.press(getByTestId('notification-capture-disclosure-accept'));

    await waitFor(() => {
      expect(mockOpenAccessSettings).toHaveBeenCalledTimes(1);
    });

    // Return without granting access — should clear pending auto-enable
    appStateListener?.('background');
    appStateListener?.('active');
    await waitFor(() => {
      expect(mockIsAccessGranted).toHaveBeenCalledTimes(2);
    });

    // Later grant access and return — must NOT unexpectedly auto-enable
    appStateListener?.('background');
    appStateListener?.('active');
    await waitFor(() => {
      expect(getByTestId('notification-access-status')).toHaveTextContent('Đã cấp quyền');
    });
    expect(mockSyncConfig).not.toHaveBeenCalled();
    expect(mockRequestRebind).not.toHaveBeenCalled();

    addEventListenerSpy.mockRestore();
  });

  it('themes Notification Capture section with CARENTA tokens across dark and light modes', async () => {
    const darkColors = getComponentColors(darkPalette);
    const lightColors = getComponentColors(lightPalette);
    const runtime = createMockRuntime({ getForwardingAlias });

    const { getByTestId, getByText } = await render(
      <ThemeProvider initialMode="dark" storage={noopThemeStorage}>
        <AuthProvider runtime={runtime}>
          <ThemeToggleButton />
          <AutoCaptureSettingsScreen />
        </AuthProvider>
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(getByTestId('notification-capture-section')).toBeTruthy();
    });

    expect(
      StyleSheet.flatten(getByText('Tự động đọc thông báo ngân hàng & MoMo').props.style).color
    ).toBe(darkColors.text);

    await fireEvent.press(getByTestId('theme-toggle-button'));

    expect(
      StyleSheet.flatten(getByText('Tự động đọc thông báo ngân hàng & MoMo').props.style).color
    ).toBe(lightColors.text);
  });

  it('disables controls, shows a dev-build notice, and skips bridge calls when native module is unavailable (Expo Go)', async () => {
    mockIsModuleAvailable.mockReturnValue(false);
    const runtime = createMockRuntime({ getForwardingAlias });

    const { getByTestId } = await render(
      <AuthProvider runtime={runtime}>
        <AutoCaptureSettingsScreen />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('notification-capture-dev-build-notice')).toBeTruthy();
    });

    expect(
      getByTestId('notification-capture-master-toggle').props.accessibilityState
    ).toMatchObject({ disabled: true });
    for (const source of NOTIFICATION_CAPTURE_SOURCES) {
      expect(
        getByTestId(`notification-source-toggle-${source.id}`).props.accessibilityState
      ).toMatchObject({ disabled: true });
    }

    await fireEvent.press(getByTestId('notification-capture-master-toggle'));
    await fireEvent.press(getByTestId('notification-source-toggle-momo'));

    expect(mockSyncConfig).not.toHaveBeenCalled();
    expect(mockOpenAccessSettings).not.toHaveBeenCalled();
    expect(mockIsAccessGranted).not.toHaveBeenCalled();
    expect(mockGetPostNotificationsStatus).not.toHaveBeenCalled();
    expect(mockGetConfig).not.toHaveBeenCalled();
  });

  it('shows an error and clears pending disclosure auto-enable when openNotificationAccessSettings returns false', async () => {
    let appStateListener: ((state: AppStateStatus) => void) | undefined;
    const addEventListenerSpy = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, handler) => {
        appStateListener = handler;
        return { remove: jest.fn() };
      });

    mockIsAccessGranted.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    mockOpenAccessSettings.mockResolvedValue(false);
    const runtime = createMockRuntime({ getForwardingAlias });

    const { getByTestId } = await render(
      <AuthProvider runtime={runtime}>
        <AutoCaptureSettingsScreen />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('notification-access-status')).toHaveTextContent('Chưa cấp quyền');
    });

    await fireEvent.press(getByTestId('notification-capture-master-toggle'));
    await fireEvent.press(getByTestId('notification-capture-disclosure-accept'));

    await waitFor(() => {
      expect(getByTestId('notification-capture-error')).toHaveTextContent(
        'Không thể mở cài đặt Quyền truy cập thông báo.'
      );
    });

    appStateListener?.('background');
    appStateListener?.('active');

    await waitFor(() => {
      expect(getByTestId('notification-access-status')).toHaveTextContent('Đã cấp quyền');
    });
    expect(mockSyncConfig).not.toHaveBeenCalled();
    expect(mockRequestRebind).not.toHaveBeenCalled();

    addEventListenerSpy.mockRestore();
  });

  it('preserves an explicitly saved empty enabledPackages list when master switch is off', async () => {
    mockGetConfig.mockResolvedValue({
      enabled: false,
      signedIn: true,
      enabledPackages: [],
      apiBaseUrl: 'https://api.carenta.example',
    });
    const runtime = createMockRuntime({ getForwardingAlias });

    const { getByTestId } = await render(
      <AuthProvider runtime={runtime}>
        <AutoCaptureSettingsScreen />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(mockGetConfig).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      for (const source of NOTIFICATION_CAPTURE_SOURCES) {
        expect(
          getByTestId(`notification-source-toggle-${source.id}`).props.accessibilityState
        ).toMatchObject({ checked: false });
      }
    });
  });

  it('keeps all 7 default sources checked for a fresh native store (signedIn: false, empty enabledPackages)', async () => {
    mockGetConfig.mockResolvedValue({
      enabled: false,
      signedIn: false,
      enabledPackages: [],
      apiBaseUrl: null,
    });
    const runtime = createMockRuntime({ getForwardingAlias });

    const { getByTestId } = await render(
      <AuthProvider runtime={runtime}>
        <AutoCaptureSettingsScreen />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(mockGetConfig).toHaveBeenCalledTimes(1);
    });
    for (const source of NOTIFICATION_CAPTURE_SOURCES) {
      expect(
        getByTestId(`notification-source-toggle-${source.id}`).props.accessibilityState
      ).toMatchObject({ checked: true });
    }
  });
});
