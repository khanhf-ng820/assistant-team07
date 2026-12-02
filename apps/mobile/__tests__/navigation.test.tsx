import { fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import RootLayout from '../app/_layout';
import TabsLayout from '../app/(tabs)/_layout';
import StatsScreen from '../app/(tabs)/index';
import SavingsScreen from '../app/(tabs)/savings';
import CalendarDetailScreen from '../app/calendar-detail';
import CaptureConfirmScreen from '../app/capture/confirm';
import VoiceCaptureRoute from '../app/capture/voice';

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

const routes = {
  _layout: RootLayout,
  '(tabs)/_layout': TabsLayout,
  '(tabs)/index': StatsScreen,
  '(tabs)/savings': SavingsScreen,
  'calendar-detail': CalendarDetailScreen,
  'capture/confirm': CaptureConfirmScreen,
  'capture/voice': VoiceCaptureRoute,
};

it('starts on Stats and switches between exactly two tabs', async () => {
  await renderRouter(routes, { initialUrl: '/' });
  expect(screen.getAllByRole('tab')).toHaveLength(2);
  expect(screen.getByRole('tab', { name: 'Thống kê' })).toBeSelected();
  await fireEvent.press(screen.getByRole('tab', { name: 'Tiết kiệm' }));
  expect(screen.getByRole('tab', { name: 'Tiết kiệm' })).toBeSelected();
  expect(screen.getByRole('header', { name: 'Heo tiết kiệm' })).toBeVisible();
});

it.each(['Thống kê', 'Tiết kiệm'])('opens and closes the same chooser from %s without changing tabs', async (tab) => {
  await renderRouter(routes, { initialUrl: '/' });
  await fireEvent.press(screen.getByRole('tab', { name: tab }));
  await fireEvent.press(screen.getByRole('button', { name: 'Thêm giao dịch' }));

  // Manual entry (Phase 1) and Voice capture (Slice 3 / #113) are enabled
  expect(screen.getByRole('button', { name: 'Nhập thủ công' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Ghi âm' })).toBeEnabled();

  // OCR capture remains a placeholder
  expect(screen.getByRole('button', { name: 'Quét hóa đơn — Chưa triển khai' })).toBeDisabled();

  await fireEvent.press(screen.getByRole('button', { name: 'Đóng lựa chọn' }));
  expect(screen.queryByText('Chọn cách ghi giao dịch')).toBeNull();
  expect(screen.getByRole('tab', { name: tab })).toBeSelected();
});

it('opens ManualEntryModal when selecting Nhập thủ công from Tiết kiệm tab', async () => {
  await renderRouter(routes, { initialUrl: '/savings' });
  expect(screen.getByRole('tab', { name: 'Tiết kiệm' })).toBeSelected();
  await fireEvent.press(screen.getByRole('button', { name: 'Thêm giao dịch' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Nhập thủ công' }));

  // Verifies ManualEntryModal mounted at root layout opens successfully from Tiết kiệm tab
  expect(screen.getByText('Thêm khoản chi')).toBeVisible();
  expect(screen.getByTestId('remaining-budget-badge')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('manual-entry-back'));
  expect(screen.queryByText('Thêm khoản chi')).toBeNull();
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
  await fireEvent.press(screen.getByRole('button', { name: 'Ghi âm' }));

  expect(screen.getByTestId('voice-capture-modal')).toBeVisible();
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

it('handles empty /capture/confirm route and navigates back to Stats landing view', async () => {
  await renderRouter(routes, { initialUrl: '/capture/confirm' });
  expect(screen.getByText('Chưa có bản nháp cần xác nhận')).toBeVisible();

  await fireEvent.press(screen.getByTestId('confirm-empty-back-button'));
  expect(screen.getByRole('tab', { name: 'Thống kê' })).toBeSelected();
  expect(screen.getByTestId('greeting-header')).toBeVisible();
});
