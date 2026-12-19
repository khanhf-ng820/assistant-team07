import { clearLastNotificationResponse, useLastNotificationResponse } from 'expo-notifications';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { Text } from 'react-native';
import RootLayout from '../app/_layout';
import TabsLayout from '../app/(tabs)/_layout';
import StatsScreen from '../app/(tabs)/index';
import SavingsScreen from '../app/(tabs)/savings';
import MenuScreen from '../app/(tabs)/menu';
import CalendarDetailScreen from '../app/calendar-detail';
import OnboardingScreen from '../app/onboarding';
import CaptureConfirmScreen from '../app/capture/confirm';
import VoiceCaptureRoute from '../app/capture/voice';
import { selectCaptureChooserOption } from './helpers/captureChooser';

jest.mock('../src/capture/permissions', () => ({
  ...jest.requireActual('../src/capture/permissions'),
  requestCapturePermission: async (kind: string) => ({ kind, outcome: 'granted', canAskAgain: true }),
}));

jest.mock('../src/voice/voiceRecorderAdapter', () => ({
  MAX_RECORDING_DURATION_MS: 30_000,
  METERING_POLL_INTERVAL_MS: 100,
  formatRecordingTimer: () => '0:00 / 0:30',
  normalizeMeteringDb: () => null,
  useExpoVoiceRecorderAdapter: () => ({
    getPermission: async () => ({ granted: true, canAskAgain: true, status: 'granted' }),
    requestPermission: async () => ({ granted: true, canAskAgain: true, status: 'granted' }),
    start: async () => {},
    stop: async () => null,
    cancel: async () => {},
    deleteTempFile: () => {},
    readAudioBase64: async () => '',
    status: { isRecording: false, durationMillis: 0, meteringDb: undefined },
  }),
}));

jest.mock('expo-notifications', () => ({
  useLastNotificationResponse: jest.fn(() => null),
  clearLastNotificationResponse: jest.fn(),
  cancelScheduledNotificationAsync: jest.fn(async () => {}),
}));

const routes = {
  _layout: RootLayout,
  '(tabs)/_layout': TabsLayout,
  '(tabs)/index': StatsScreen,
  '(tabs)/menu': MenuScreen,
  '(tabs)/savings': SavingsScreen,
  'calendar-detail': CalendarDetailScreen,
  onboarding: OnboardingScreen,
  'capture/confirm': CaptureConfirmScreen,
  'capture/ocr': () => <Text>Receipt camera route</Text>,
  'capture/voice': VoiceCaptureRoute,
};

it('starts on Stats and switches among the three Figma navigation tabs', async () => {
  await renderRouter(routes, { initialUrl: '/' });
  expect(screen.getAllByRole('tab')).toHaveLength(3);
  expect(screen.getByRole('tab', { name: 'Thống kê' })).toBeSelected();
  await fireEvent.press(screen.getByRole('tab', { name: 'Menu' }));
  expect(screen.getByRole('tab', { name: 'Menu' })).toBeSelected();
  expect(screen.getByTestId('home-ai-hub-section')).toBeVisible();
  await fireEvent.press(screen.getByRole('tab', { name: 'Tiết kiệm' }));
  expect(screen.getByRole('tab', { name: 'Tiết kiệm' })).toBeSelected();
  expect(screen.getByRole('header', { name: 'Tiết kiệm cùng heo đất' })).toBeVisible();
});

it.each(['Thống kê', 'Menu', 'Tiết kiệm'])('opens and closes the same 3-option chooser from %s without changing tabs', async (tab) => {
  await renderRouter(routes, { initialUrl: '/' });
  await fireEvent.press(screen.getByRole('tab', { name: tab }));
  await fireEvent.press(screen.getByRole('button', { name: 'Thêm giao dịch' }));

  // All 3 capture options are enabled in Phase 2 (Issues #45, #51)
  for (const method of ['Nhập thủ công', 'Quét hóa đơn', 'Ghi âm']) {
    expect(screen.getByRole('button', { name: method })).toBeEnabled();
  }

  await fireEvent.press(screen.getByRole('button', { name: 'Đóng lựa chọn' }));
  await waitFor(() => {
    expect(screen.queryByText('Chọn cách ghi giao dịch')).toBeNull();
  });
  expect(screen.getByRole('tab', { name: tab })).toBeSelected();
});

it('opens the receipt camera route from the shared capture chooser', async () => {
  await renderRouter(routes, { initialUrl: '/savings' });
  await fireEvent.press(screen.getByRole('button', { name: 'Thêm giao dịch' }));
  await selectCaptureChooserOption(screen.getByRole('button', { name: 'Quét hóa đơn' }));
  expect(await screen.findByText('Receipt camera route')).toBeVisible();
});

it('opens ManualEntryModal when selecting Nhập thủ công from Tiết kiệm tab and locks plus button while busy', async () => {
  await renderRouter(routes, { initialUrl: '/savings' });
  expect(screen.getByRole('tab', { name: 'Tiết kiệm' })).toBeSelected();
  await fireEvent.press(screen.getByRole('button', { name: 'Thêm giao dịch' }));
  await selectCaptureChooserOption(screen.getByRole('button', { name: 'Nhập thủ công' }));

  // Verifies ManualEntryModal mounted at root layout opens successfully from Tiết kiệm tab
  expect(screen.getByText('Thêm khoản chi')).toBeVisible();
  expect(screen.getByTestId('remaining-budget-badge')).toBeTruthy();

  // Plus button is disabled while manual entry modal is active
  expect(screen.getByRole('button', { name: 'Thêm giao dịch', hidden: true })).toBeDisabled();

  await fireEvent.press(screen.getByTestId('manual-entry-back'));
  expect(screen.queryByText('Thêm khoản chi')).toBeNull();
});

it('dismisses CaptureChooser modal before opening ManualEntryModal on iOS to prevent modal overlap freeze', async () => {
  await renderRouter(routes, { initialUrl: '/' });
  await fireEvent.press(screen.getByRole('button', { name: 'Thêm giao dịch' }));
  const captureModal = screen.getByTestId('capture-modal');
  expect(captureModal.props.visible).toBe(true);

  await fireEvent.press(screen.getByRole('button', { name: 'Nhập thủ công' }));

  // CaptureChooser must start dismissing immediately and ManualEntryModal must wait for onDismiss on iOS
  expect(screen.queryByTestId('capture-modal')).toBeNull();
  expect(screen.queryByText('Thêm khoản chi')).toBeNull();

  await act(async () => {
    captureModal.props.onDismiss?.();
  });
  expect(screen.getByText('Thêm khoản chi')).toBeVisible();
});

it('opens the shared Voice Capture recorder from its deep link', async () => {
  await renderRouter(routes, { initialUrl: '/capture/voice' });

  expect(screen.getByTestId('voice-capture-modal')).toBeVisible();
  expect(screen.getByTestId('voice-capture-sheet')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Dừng ghi âm' })).toBeVisible();
});

it('opens the same Voice Capture recorder from the chooser Ghi âm action', async () => {
  await renderRouter(routes, { initialUrl: '/' });
  await fireEvent.press(screen.getByRole('button', { name: 'Thêm giao dịch' }));
  await selectCaptureChooserOption(screen.getByRole('button', { name: 'Ghi âm' }));

  expect(await screen.findByTestId('voice-capture-modal')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Dừng ghi âm' })).toBeVisible();
});

it('navigates from StatsScreen to calendar-detail and returns', async () => {
  await renderRouter(routes, { initialUrl: '/' });
  await fireEvent.press(screen.getByTestId('view-detailed-calendar-button'));
  expect(screen.getByRole('header', { name: 'Lịch chi tiêu tháng' })).toBeVisible();
  expect(screen.getByTestId('monthly-budget-summary-card')).toBeVisible();

  await fireEvent.press(screen.getByTestId('calendar-back-button'));
  expect(screen.getByTestId('greeting-header')).toBeVisible();
});

it('opens /onboarding from StatsScreen wallet button and navigates back cleanly', async () => {
  await renderRouter(routes, { initialUrl: '/' });
  await fireEvent.press(screen.getByTestId('wallet-button'));

  expect(screen.getByRole('header', { name: 'Thiết lập tài chính' })).toBeVisible();
  expect(screen.getByTestId('onboarding-step-allowance')).toBeVisible();

  await fireEvent.press(screen.getByRole('button', { name: 'Quay lại' }));
  expect(screen.getByTestId('greeting-header')).toBeVisible();
});

it('handles empty /capture/confirm route and navigates back to Stats landing view', async () => {
  await renderRouter(routes, { initialUrl: '/capture/confirm' });
  expect(screen.getByText('Chưa có bản nháp cần xác nhận')).toBeVisible();

  await fireEvent.press(screen.getByTestId('confirm-empty-back-button'));
  expect(screen.getByRole('tab', { name: 'Thống kê' })).toBeSelected();
  expect(screen.getByTestId('greeting-header')).toBeVisible();
});

it('opens Stats when the user taps a habit reminder', async () => {
  const previousUrl = process.env.EXPO_PUBLIC_API_URL;
  process.env.EXPO_PUBLIC_API_URL = 'http://example.test';
  const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok: true,
    status: 200,
    headers: { get: () => null },
    json: async () => ({ suggestion: null }),
  } as unknown as Response);
  jest.mocked(useLastNotificationResponse).mockReturnValue({
    actionIdentifier: 'expo.modules.notifications.actions.DEFAULT',
    notification: {
      date: Date.now(),
      request: {
        identifier: 'reminder',
        trigger: null,
        content: {
          title: 'CARENTA', body: 'Bạn có gợi ý thói quen mới.',
          subtitle: null, categoryIdentifier: null, sound: null, threadIdentifier: null,
          data: { kind: 'carenta-habit' },
        },
      },
    },
  });
  try {
    await renderRouter(routes, { initialUrl: '/savings' });
    expect(await screen.findByTestId('greeting-header')).toBeVisible();
    expect(clearLastNotificationResponse).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls.every(([, request]) => request?.method === 'GET')).toBe(true);
  } finally {
    if (previousUrl === undefined) {
      delete process.env.EXPO_PUBLIC_API_URL;
    } else {
      process.env.EXPO_PUBLIC_API_URL = previousUrl;
    }
    fetch.mockRestore();
    jest.mocked(useLastNotificationResponse).mockReturnValue(null);
  }
});
