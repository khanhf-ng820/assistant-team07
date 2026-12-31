import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import React from 'react';
import { AppState, type AppStateStatus, Platform, Pressable, Text, View } from 'react-native';
import {
  type NativeNotificationCaptureDraft,
  dismissNotificationCaptureTrayDraft,
  getNotificationCaptureConfig,
  getNotificationCaptureTrayDrafts,
  getPostNotificationsStatus,
  isNotificationAccessGranted,
  isNotificationCaptureModuleAvailable,
  requestNotificationListenerRebind,
} from '../modules/notification-capture/src';
import AutoCaptureSettingsScreen from '../app/auto-capture';
import CaptureConfirmScreen from '../app/capture/confirm';
import type { ForwardingAliasResponse, TransactionResponse } from '../src/api/contracts';
import { ApiError } from '../src/api/errors';
import { AuthProvider } from '../src/auth/AuthContext';
import { LedgerProvider } from '../src/context/LedgerContext';
import { ThemeProvider, type ThemeStorage } from '../src/context/ThemeContext';
import type { CarentaApiClient, CarentaRuntime } from '../src/runtime/carentaRuntime';

jest.mock('../modules/notification-capture/src', () => {
  const actual = jest.requireActual('../modules/notification-capture/src');
  return {
    ...actual,
    isNotificationCaptureModuleAvailable: jest.fn(() => true),
    isNotificationAccessGranted: jest.fn(async () => true),
    openNotificationAccessSettings: jest.fn(async () => true),
    getPostNotificationsStatus: jest.fn(async () => 'granted'),
    requestPostNotificationsPermission: jest.fn(async () => 'granted'),
    syncNotificationCaptureConfig: jest.fn(async (input: unknown) => input),
    getNotificationCaptureConfig: jest.fn(async () => ({
      enabled: true,
      signedIn: true,
      enabledPackages: ['com.mservice.momotransfer'],
      apiBaseUrl: 'https://api.carenta.example',
    })),
    requestNotificationListenerRebind: jest.fn(async () => true),
    getNotificationCaptureTrayDrafts: jest.fn(async () => []),
    dismissNotificationCaptureTrayDraft: jest.fn(async () => true),
    clearNotificationCaptureNativeState: jest.fn(async () => true),
  };
});

const mockIsModuleAvailable = isNotificationCaptureModuleAvailable as jest.MockedFunction<
  typeof isNotificationCaptureModuleAvailable
>;
const mockIsAccessGranted = isNotificationAccessGranted as jest.MockedFunction<
  typeof isNotificationAccessGranted
>;
const mockGetPostNotificationsStatus = getPostNotificationsStatus as jest.MockedFunction<
  typeof getPostNotificationsStatus
>;
const mockGetConfig = getNotificationCaptureConfig as jest.MockedFunction<
  typeof getNotificationCaptureConfig
>;
const mockRequestRebind = requestNotificationListenerRebind as jest.MockedFunction<
  typeof requestNotificationListenerRebind
>;
const mockGetTrayDrafts = getNotificationCaptureTrayDrafts as jest.MockedFunction<
  typeof getNotificationCaptureTrayDrafts
>;
const mockDismissTrayDraft = dismissNotificationCaptureTrayDraft as jest.MockedFunction<
  typeof dismissNotificationCaptureTrayDraft
>;

const noopThemeStorage: ThemeStorage = {
  getMode: async () => null,
  setMode: async () => {},
};

function setPlatformOS(os: 'ios' | 'android') {
  Object.defineProperty(Platform, 'OS', {
    configurable: true,
    get: () => os,
  });
}

function makeDraft(
  overrides: Partial<NativeNotificationCaptureDraft> = {}
): NativeNotificationCaptureDraft {
  const id = overrides.draftId ?? 'notif-momo-abc12345';
  return {
    draftId: id,
    sourceId: 'momo',
    sourceLabel: 'MoMo',
    packageName: 'com.mservice.momotransfer',
    kind: 'expense',
    amount: 45_000,
    category: 'food',
    categoryLabel: 'Ăn uống',
    note: 'Thanh toan Highlands Coffee',
    date: '2026-12-20',
    time: '12:30',
    postTime: 1_766_208_600_000,
    capturedAtMs: 1_766_208_600_000,
    idempotency_key: id,
    ...overrides,
  };
}

function createMockRuntime(
  apiOverrides: Partial<CarentaApiClient> = {}
): { runtime: CarentaRuntime; createTransaction: jest.Mock } {
  const createTransaction = (apiOverrides.createTransaction as jest.Mock) ?? jest.fn();
  const getForwardingAlias =
    apiOverrides.getForwardingAlias ??
    jest.fn(
      async (): Promise<ForwardingAliasResponse> => ({
        alias_email: 'carenta-tray@ingest.carenta.app',
        created_at: '2026-12-20T05:00:00Z',
        verification: null,
      })
    );

  const apiClient = {
    getForwardingAlias,
    createTransaction,
    ...apiOverrides,
  } as unknown as CarentaApiClient;

  const snapshot = {
    status: 'authenticated' as const,
    student: {
      id: 'student-a',
      email: 'student-a@hcmus.edu.vn',
      role: 'authenticated',
    },
    error: null,
    isApiConfigured: true,
    apiBaseUrl: 'https://api.carenta.example',
    canRetryRestore: false,
  };

  return {
    createTransaction,
    runtime: {
      getSnapshot: () => snapshot,
      subscribe: () => () => {},
      restore: async () => {},
      signIn: async () => {},
      signOut: async () => {},
      apiClient,
    },
  };
}

function buildRoutes(runtime: CarentaRuntime, layout: 'slot' | 'stack' = 'slot') {
  function TestLayout({ children }: { children: React.ReactNode }) {
    return (
      <ThemeProvider initialMode="dark" storage={noopThemeStorage}>
        <AuthProvider runtime={runtime}>
          <LedgerProvider initialDate="2026-12-20">{children}</LedgerProvider>
        </AuthProvider>
      </ThemeProvider>
    );
  }

  function StatsRoute() {
    const { useRouter } = jest.requireActual('expo-router');
    const router = useRouter();
    return (
      <View testID="stats-screen">
        <Text>Trang Thống kê</Text>
        <Pressable testID="stats-back-button" onPress={() => router.back()}>
          <Text>Quay lại</Text>
        </Pressable>
      </View>
    );
  }

  return {
    _layout: () => {
      const { Slot, Stack } = jest.requireActual('expo-router');
      return (
        <TestLayout>
          {layout === 'stack' ? <Stack screenOptions={{ headerShown: false }} /> : <Slot />}
        </TestLayout>
      );
    },
    'auto-capture': AutoCaptureSettingsScreen,
    'capture/confirm': CaptureConfirmScreen,
    stats: StatsRoute,
  };
}

describe('Notification Capture tray UI & deep-link handoff (#213)', () => {
  const originalPlatformDescriptor = Object.getOwnPropertyDescriptor(Platform, 'OS');

  beforeEach(() => {
    jest.clearAllMocks();
    setPlatformOS('android');
    mockIsModuleAvailable.mockReturnValue(true);
    mockIsAccessGranted.mockResolvedValue(true);
    mockGetPostNotificationsStatus.mockResolvedValue('granted');
    mockGetConfig.mockResolvedValue({
      enabled: true,
      signedIn: true,
      enabledPackages: ['com.mservice.momotransfer'],
      apiBaseUrl: 'https://api.carenta.example',
    });
    mockRequestRebind.mockResolvedValue(true);
    mockGetTrayDrafts.mockResolvedValue([]);
    mockDismissTrayDraft.mockResolvedValue(true);
  });

  afterEach(() => {
    if (originalPlatformDescriptor) {
      Object.defineProperty(Platform, 'OS', originalPlatformDescriptor);
    }
  });

  it('renders the 24-hour on-device tray with details and enforces a maximum of 20 items', async () => {
    const drafts = Array.from({ length: 22 }, (_, i) =>
      makeDraft({
        draftId: `notif-momo-item-${i}`,
        amount: 30_000 + i * 1_000,
        note: `Giao dich ${i}`,
        categoryLabel: 'Ăn uống',
      })
    );
    mockGetTrayDrafts.mockResolvedValue(drafts);
    const { runtime } = createMockRuntime();

    await renderRouter(buildRoutes(runtime), { initialUrl: '/auto-capture' });

    await waitFor(() => {
      expect(screen.getByTestId('notification-tray-count')).toHaveTextContent('20/20');
    });

    expect(screen.getByTestId('notification-tray-amount-notif-momo-item-0')).toHaveTextContent(
      /30\.000/
    );
    expect(screen.getByTestId('notification-tray-source-notif-momo-item-0')).toHaveTextContent(
      'MoMo'
    );
    expect(screen.getByTestId('notification-tray-note-notif-momo-item-0')).toHaveTextContent(
      'Giao dich 0'
    );
    expect(screen.getByTestId('notification-tray-category-notif-momo-item-0')).toHaveTextContent(
      'Ăn uống'
    );
    expect(screen.getByTestId('notification-tray-timestamp-notif-momo-item-0')).toHaveTextContent(
      /12:30/
    );
    expect(screen.getByTestId('notification-tray-item-notif-momo-item-19')).toBeTruthy();
    expect(screen.queryByTestId('notification-tray-item-notif-momo-item-20')).toBeNull();
  });

  it('dismisses a tray item locally without sending anything to FastAPI', async () => {
    const draft = makeDraft();
    mockGetTrayDrafts.mockResolvedValue([draft]);
    const { runtime, createTransaction } = createMockRuntime();

    await renderRouter(buildRoutes(runtime), { initialUrl: '/auto-capture' });

    await waitFor(() => {
      expect(screen.getByTestId(`notification-tray-item-${draft.draftId}`)).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId(`notification-tray-dismiss-${draft.draftId}`));

    await waitFor(() => {
      expect(mockDismissTrayDraft).toHaveBeenCalledWith(draft.draftId);
      expect(screen.queryByTestId(`notification-tray-item-${draft.draftId}`)).toBeNull();
    });
    expect(createTransaction).not.toHaveBeenCalled();
  });

  it('confirms a tray item with its deterministic idempotency_key and removes it on success', async () => {
    const draft = makeDraft({
      draftId: 'notif-momo-confirm-1',
      idempotency_key: 'notif-momo-confirm-1',
      amount: 45_000,
      note: 'Highlands Coffee',
    });
    mockGetTrayDrafts.mockResolvedValue([draft]);
    const createTransaction = jest.fn(async (): Promise<TransactionResponse> => ({
      id: 'tx-100',
      amount: 45_000,
      kind: 'expense',
      category: 'food',
      date: '2026-12-20',
      note: 'Highlands Coffee',
      idempotency_key: 'notif-momo-confirm-1',
      created_at: '2026-12-20T05:30:00Z',
    }));
    const { runtime } = createMockRuntime({ createTransaction });

    await renderRouter(buildRoutes(runtime), { initialUrl: '/auto-capture' });

    await waitFor(() => {
      expect(screen.getByTestId(`notification-tray-confirm-${draft.draftId}`)).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId(`notification-tray-confirm-${draft.draftId}`));

    await waitFor(() => {
      expect(createTransaction).toHaveBeenCalledWith({
        amount: 45_000,
        kind: 'expense',
        category: 'food',
        date: '2026-12-20',
        note: 'Highlands Coffee',
        idempotency_key: 'notif-momo-confirm-1',
      });
      expect(mockDismissTrayDraft).toHaveBeenCalledWith('notif-momo-confirm-1');
      expect(screen.queryByTestId(`notification-tray-item-${draft.draftId}`)).toBeNull();
    });
  });

  it('keeps the tray item visible and shows an error when confirmation fails', async () => {
    const draft = makeDraft({ draftId: 'notif-momo-fail-1' });
    mockGetTrayDrafts.mockResolvedValue([draft]);
    const createTransaction = jest.fn(async () => {
      throw new ApiError({
        code: 'NETWORK_ERROR',
        status: 0,
        message: 'Offline',
        retryable: true,
        userMessage: 'Không có kết nối mạng.',
      });
    });
    const { runtime } = createMockRuntime({ createTransaction });

    await renderRouter(buildRoutes(runtime), { initialUrl: '/auto-capture' });

    await waitFor(() => {
      expect(screen.getByTestId(`notification-tray-confirm-${draft.draftId}`)).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId(`notification-tray-confirm-${draft.draftId}`));

    await waitFor(() => {
      expect(screen.getByTestId('notification-tray-error')).toHaveTextContent(
        'Không có kết nối mạng.'
      );
    });
    expect(mockDismissTrayDraft).not.toHaveBeenCalled();
    expect(screen.getByTestId(`notification-tray-item-${draft.draftId}`)).toBeTruthy();
  });

  it('hands off to MU01 large-amount confirmation when confirming from tray returns 422', async () => {
    const draft = makeDraft({
      draftId: 'notif-vcb-large-1',
      sourceId: 'vcb',
      sourceLabel: 'Vietcombank',
      amount: 12_000_000,
      note: 'Chuyen khoan mua laptop',
    });
    mockGetTrayDrafts.mockResolvedValue([draft]);
    const createTransaction = jest.fn(async () => {
      throw new ApiError({
        code: 'LARGE_AMOUNT_CONFIRMATION_REQUIRED',
        status: 422,
        message: 'Confirm large amount',
        retryable: false,
        userMessage: 'Số tiền này lớn bất thường. Vui lòng kiểm tra lại và xác nhận nếu đúng.',
      });
    });
    const { runtime } = createMockRuntime({ createTransaction });

    await renderRouter(buildRoutes(runtime), { initialUrl: '/auto-capture' });

    await waitFor(() => {
      expect(screen.getByTestId(`notification-tray-confirm-${draft.draftId}`)).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId(`notification-tray-confirm-${draft.draftId}`));

    await waitFor(() => {
      expect(screen).toHavePathname('/capture/confirm');
      expect(screen.getByTestId('ai-confirm-submit-button')).toHaveTextContent(
        'Xác nhận khoản chi lớn'
      );
    });
    expect(mockDismissTrayDraft).not.toHaveBeenCalled();
  });

  it('routes Edit from tray into a pre-filled editable Capture Draft and preserves idempotency_key', async () => {
    const draft = makeDraft({
      draftId: 'notif-momo-edit-1',
      idempotency_key: 'notif-momo-edit-1',
      amount: 55_000,
      note: 'Com tam',
    });
    mockGetTrayDrafts.mockResolvedValue([draft]);
    const createTransaction = jest.fn(async (): Promise<TransactionResponse> => ({
      id: 'tx-edited-1',
      amount: 55_000,
      kind: 'expense',
      category: 'food',
      date: '2026-12-20',
      note: 'Com tam suon bi',
      idempotency_key: 'notif-momo-edit-1',
      created_at: '2026-12-20T05:30:00Z',
    }));
    const { runtime } = createMockRuntime({ createTransaction });

    await renderRouter(buildRoutes(runtime), { initialUrl: '/auto-capture' });

    await waitFor(() => {
      expect(screen.getByTestId(`notification-tray-edit-${draft.draftId}`)).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId(`notification-tray-edit-${draft.draftId}`));

    await waitFor(() => {
      expect(screen).toHavePathname('/capture/confirm');
      expect(screen.getByTestId('ai-confirm-note')).toHaveTextContent('Com tam');
    });

    await fireEvent.press(screen.getByTestId('ai-quick-edit-button'));
    await fireEvent.changeText(screen.getByTestId('quick-edit-note-input'), 'Com tam suon bi');
    await fireEvent.press(screen.getByTestId('quick-edit-apply-button'));

    await waitFor(() => {
      expect(screen.getByTestId('ai-confirm-note')).toHaveTextContent('Com tam suon bi');
    });

    await fireEvent.press(screen.getByTestId('ai-confirm-submit-button'));

    await waitFor(() => {
      expect(createTransaction).toHaveBeenCalledWith({
        amount: 55_000,
        kind: 'expense',
        category: 'food',
        date: '2026-12-20',
        note: 'Com tam suon bi',
        idempotency_key: 'notif-momo-edit-1',
      });
      expect(mockDismissTrayDraft).toHaveBeenCalledWith('notif-momo-edit-1');
      expect(screen).toHavePathname('/stats');
    });
  });

  it('deep-links from a notification body or tap-to-save fallback into a pre-filled Capture Draft', async () => {
    const draft = makeDraft({
      draftId: 'notif-momo-dl-1',
      idempotency_key: 'notif-momo-dl-1',
      amount: 65_000,
      note: 'GrabFood trua',
      category: 'food',
      categoryLabel: 'Ăn uống',
      date: '2026-12-20',
    });
    mockGetTrayDrafts.mockResolvedValue([draft]);
    const createTransaction = jest.fn(async (): Promise<TransactionResponse> => ({
      id: 'tx-dl-1',
      amount: 65_000,
      kind: 'expense',
      category: 'food',
      date: '2026-12-20',
      note: 'GrabFood trua',
      idempotency_key: 'notif-momo-dl-1',
      created_at: '2026-12-20T05:30:00Z',
    }));
    const { runtime } = createMockRuntime({ createTransaction });

    await renderRouter(buildRoutes(runtime), {
      initialUrl: '/capture/confirm?draftId=notif-momo-dl-1',
    });

    await waitFor(() => {
      expect(screen.getByTestId('ai-confirm-amount')).toHaveTextContent(/65\.000/);
    });
    expect(screen.getByTestId('ai-confirm-category')).toHaveTextContent('Ăn uống');
    expect(screen.getByTestId('ai-confirm-note')).toHaveTextContent('GrabFood trua');
    expect(screen.getByTestId('ai-confirm-submit-button')).toHaveTextContent('Xác nhận');

    await fireEvent.press(screen.getByTestId('ai-confirm-submit-button'));
    await waitFor(() => {
      expect(createTransaction).toHaveBeenCalledWith({
        amount: 65_000,
        kind: 'expense',
        category: 'food',
        date: '2026-12-20',
        note: 'GrabFood trua',
        idempotency_key: 'notif-momo-dl-1',
      });
      expect(mockDismissTrayDraft).toHaveBeenCalledWith('notif-momo-dl-1');
    });
  });

  it('surfaces MU01 large-amount confirmation on deep-link handoff with reason=large_amount', async () => {
    const draft = makeDraft({
      draftId: 'notif-vcb-mu01',
      idempotency_key: 'notif-vcb-mu01',
      amount: 15_000_000,
      note: 'Dong hoc phi',
      category: 'education',
      categoryLabel: 'Học tập',
    });
    mockGetTrayDrafts.mockResolvedValue([draft]);
    const createTransaction = jest.fn(async (): Promise<TransactionResponse> => ({
      id: 'tx-mu01-1',
      amount: 15_000_000,
      kind: 'expense',
      category: 'education',
      date: '2026-12-20',
      note: 'Dong hoc phi',
      idempotency_key: 'notif-vcb-mu01',
      created_at: '2026-12-20T05:30:00Z',
    }));
    const { runtime } = createMockRuntime({ createTransaction });

    await renderRouter(buildRoutes(runtime), {
      initialUrl: '/capture/confirm?draftId=notif-vcb-mu01&reason=large_amount',
    });

    await waitFor(() => {
      expect(screen.getByTestId('ai-confirm-error-banner')).toHaveTextContent(
        'Số tiền này lớn bất thường. Vui lòng kiểm tra lại và xác nhận nếu đúng.'
      );
    });
    expect(screen.getByTestId('ai-confirm-submit-button')).toHaveTextContent(
      'Xác nhận khoản chi lớn'
    );

    await fireEvent.press(screen.getByTestId('ai-confirm-submit-button'));
    await waitFor(() => {
      expect(createTransaction).toHaveBeenCalledWith({
        amount: 15_000_000,
        kind: 'expense',
        category: 'education',
        date: '2026-12-20',
        note: 'Dong hoc phi',
        idempotency_key: 'notif-vcb-mu01',
        confirm_large_amount: true,
      });
      expect(mockDismissTrayDraft).toHaveBeenCalledWith('notif-vcb-mu01');
    });
  });

  it('handles missing or expired draft IDs gracefully without crashing or creating empty drafts', async () => {
    mockGetTrayDrafts.mockResolvedValue([]);
    const { runtime, createTransaction } = createMockRuntime();

    await renderRouter(buildRoutes(runtime), {
      initialUrl: '/capture/confirm?draftId=expired-draft-999',
    });

    await waitFor(() => {
      expect(screen.getByTestId('confirm-draft-not-found')).toBeTruthy();
    });
    expect(screen.getByText('Bản nháp không còn khả dụng')).toBeTruthy();
    expect(createTransaction).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('confirm-empty-back-button'));
    await waitFor(() => {
      expect(screen).toHavePathname('/stats');
    });
  });

  it('fails closed with a retryable error when reading the native tray rejects', async () => {
    const draft = makeDraft({ draftId: 'notif-momo-retry-1', amount: 42_000 });
    mockGetTrayDrafts
      .mockRejectedValueOnce(new Error('Keystore locked'))
      .mockResolvedValueOnce([draft]);
    const { runtime, createTransaction } = createMockRuntime();

    await renderRouter(buildRoutes(runtime), {
      initialUrl: '/capture/confirm?draftId=notif-momo-retry-1',
    });

    await waitFor(() => {
      expect(screen.getByTestId('confirm-draft-load-error')).toBeTruthy();
    });
    expect(screen.queryByTestId('confirm-draft-not-found')).toBeNull();
    expect(createTransaction).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('confirm-retry-load-button'));
    await waitFor(() => {
      expect(screen.getByTestId('ai-confirm-amount')).toHaveTextContent(/42\.000/);
    });
  });

  it('keeps the tray item visible with an error when native dismiss returns false', async () => {
    const draft = makeDraft({ draftId: 'notif-momo-dismiss-false' });
    mockGetTrayDrafts.mockResolvedValue([draft]);
    mockDismissTrayDraft.mockResolvedValue(false);
    const { runtime, createTransaction } = createMockRuntime();

    await renderRouter(buildRoutes(runtime), { initialUrl: '/auto-capture' });

    await waitFor(() => {
      expect(screen.getByTestId(`notification-tray-dismiss-${draft.draftId}`)).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId(`notification-tray-dismiss-${draft.draftId}`));

    await waitFor(() => {
      expect(screen.getByTestId('notification-tray-error')).toHaveTextContent(
        'Không thể bỏ qua bản nháp. Vui lòng thử lại.'
      );
    });
    expect(screen.getByTestId(`notification-tray-item-${draft.draftId}`)).toBeTruthy();
    expect(createTransaction).not.toHaveBeenCalled();
  });

  it('reloads the tray when Auto-Capture Settings regains focus in a Stack after saving a draft from the edit screen', async () => {
    const draft = makeDraft({
      draftId: 'notif-momo-stack-1',
      idempotency_key: 'notif-momo-stack-1',
      amount: 65_000,
      note: 'Ca phe sang',
    });
    const nativeTrayDrafts: NativeNotificationCaptureDraft[] = [draft];
    mockGetTrayDrafts.mockImplementation(async () => [...nativeTrayDrafts]);
    mockDismissTrayDraft.mockImplementation(async (draftId: string) => {
      const index = nativeTrayDrafts.findIndex((item) => item.draftId === draftId);
      if (index === -1) {
        return false;
      }
      nativeTrayDrafts.splice(index, 1);
      return true;
    });

    const createTransaction = jest.fn(async (): Promise<TransactionResponse> => ({
      id: 'tx-stack-1',
      amount: 65_000,
      kind: 'expense',
      category: 'food',
      date: '2026-12-20',
      note: 'Ca phe sang',
      idempotency_key: 'notif-momo-stack-1',
      created_at: '2026-12-20T05:30:00Z',
    }));
    const { runtime } = createMockRuntime({ createTransaction });

    await renderRouter(buildRoutes(runtime, 'stack'), { initialUrl: '/auto-capture' });

    await waitFor(() => {
      expect(screen.getByTestId('notification-tray-item-notif-momo-stack-1')).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId('notification-tray-edit-notif-momo-stack-1'));

    await waitFor(() => {
      expect(screen.getByTestId('ai-confirm-submit-button')).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId('ai-confirm-submit-button'));

    await waitFor(() => {
      expect(createTransaction).toHaveBeenCalledTimes(1);
      expect(mockDismissTrayDraft).toHaveBeenCalledWith('notif-momo-stack-1');
      expect(screen).toHavePathname('/stats');
    });

    await fireEvent.press(screen.getByTestId('stats-back-button'));

    await waitFor(() => {
      expect(screen).toHavePathname('/auto-capture');
      expect(screen.queryByTestId('notification-tray-item-notif-momo-stack-1')).toBeNull();
      expect(screen.getByTestId('notification-tray-empty')).toBeTruthy();
      expect(screen.getByTestId('notification-tray-count')).toHaveTextContent('0/20');
    });
  });

  it('ignores a stale in-flight tray reload that resolves after a draft is dismissed locally', async () => {
    const draft = makeDraft({ draftId: 'notif-momo-race-1' });
    let resolveStaleReload!: (drafts: NativeNotificationCaptureDraft[]) => void;
    const staleReloadPromise = new Promise<NativeNotificationCaptureDraft[]>((resolve) => {
      resolveStaleReload = resolve;
    });
    mockGetTrayDrafts
      .mockResolvedValueOnce([draft])
      .mockReturnValueOnce(staleReloadPromise);

    const changeListeners: ((state: AppStateStatus) => void)[] = [];
    const addEventListenerSpy = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((type, handler) => {
        if (type === 'change') {
          changeListeners.push(handler as (state: AppStateStatus) => void);
        }
        return { remove: jest.fn() };
      });

    try {
      const { runtime } = createMockRuntime();
      await renderRouter(buildRoutes(runtime, 'stack'), { initialUrl: '/auto-capture' });

      await waitFor(() => {
        expect(screen.getByTestId('notification-tray-item-notif-momo-race-1')).toBeTruthy();
      });

      await act(async () => {
        for (const listener of changeListeners) {
          listener('background');
          listener('active');
        }
      });

      await waitFor(() => {
        expect(mockGetTrayDrafts).toHaveBeenCalledTimes(2);
      });

      await fireEvent.press(screen.getByTestId('notification-tray-dismiss-notif-momo-race-1'));

      await waitFor(() => {
        expect(mockDismissTrayDraft).toHaveBeenCalledWith('notif-momo-race-1');
        expect(screen.queryByTestId('notification-tray-item-notif-momo-race-1')).toBeNull();
        expect(screen.getByTestId('notification-tray-empty')).toBeTruthy();
      });

      await act(async () => {
        resolveStaleReload([draft]);
        await staleReloadPromise;
      });

      expect(screen.queryByTestId('notification-tray-item-notif-momo-race-1')).toBeNull();
      expect(screen.getByTestId('notification-tray-empty')).toBeTruthy();
    } finally {
      addEventListenerSpy.mockRestore();
    }
  });
});
