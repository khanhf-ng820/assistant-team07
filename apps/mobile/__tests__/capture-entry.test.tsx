import { fireEvent, renderRouter, screen, testRouter } from 'expo-router/testing-library';
import { waitFor } from '@testing-library/react-native';
import RootLayout from '../app/_layout';
import TabsLayout from '../app/(tabs)/_layout';
import MenuScreen from '../app/(tabs)/index';
import StatsScreen from '../app/(tabs)/stats';
import SavingsScreen from '../app/(tabs)/savings';
import CaptureIndex from '../app/capture/index';
import CaptureOcr from '../app/capture/ocr';
import CaptureVoice from '../app/capture/voice';
import CaptureManual from '../app/capture/manual';
import UnknownCapture from '../app/capture/[kind]';
import NotFoundRoute from '../app/+not-found';
import { capturePath } from '../src/capture/routes';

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
  '(tabs)/index': MenuScreen,
  '(tabs)/stats': StatsScreen,
  '(tabs)/savings': SavingsScreen,
  'capture/index': CaptureIndex,
  'capture/ocr': CaptureOcr,
  'capture/voice': CaptureVoice,
  'capture/manual': CaptureManual,
  'capture/[kind]': UnknownCapture,
  '+not-found': NotFoundRoute,
};

jest.mock('expo-camera', () => ({
  useCameraPermissions: () => [null, jest.fn()],
}));

it('opens the receipt camera and gallery entry directly from the OCR deep link', async () => {
  await renderRouter(routes, { initialUrl: capturePath('ocr') });

  expect(screen).toHavePathname(capturePath('ocr'));
  expect(screen.getByRole('header', { name: 'Quét hóa đơn' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Mở camera' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Chọn ảnh từ thư viện' })).toBeVisible();
});

it('opens the shared Voice Capture recorder from its deep-link path', async () => {
  await renderRouter(routes, { initialUrl: capturePath('voice') });

  expect(screen).toHavePathname(capturePath('voice'));
  expect(screen.getByTestId('voice-capture-modal')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Dừng ghi âm' })).toBeVisible();
});

it('returns home after leaving the OCR capture entry', async () => {
  await renderRouter(routes, { initialUrl: '/capture/ocr' });
  await fireEvent.press(screen.getByRole('button', { name: 'Quay lại' }));

  expect(screen).toHavePathname('/');
  expect(screen.getByRole('tab', { name: 'Menu' })).toBeSelected();
});

it('opens ManualEntryModal from carenta://capture/manual and restores home on back', async () => {
  await renderRouter(routes, { initialUrl: capturePath('manual') });

  expect(screen).toHavePathname('/');
  expect(screen.getByText('Thêm khoản chi')).toBeVisible();
  expect(screen.getByTestId('remaining-budget-badge')).toBeTruthy();

  await fireEvent.press(screen.getByTestId('manual-entry-back'));
  expect(screen.queryByText('Thêm khoản chi')).toBeNull();
  expect(screen.getByRole('tab', { name: 'Menu' })).toBeSelected();
});

it('resolves App Actions feature parameter query to the matching capture route', async () => {
  await renderRouter(routes, { initialUrl: '/capture?feature=capture_voice' });

  expect(screen).toHavePathname('/capture/voice');
  expect(screen.getByTestId('voice-capture-modal')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Dừng ghi âm' })).toBeVisible();
});

it('opens ManualEntryModal when App Actions feature resolves to manual', async () => {
  await renderRouter(routes, { initialUrl: '/capture?feature=Nh%E1%BA%ADp%20tay' });

  expect(screen).toHavePathname('/');
  expect(screen.getByText('Thêm khoản chi')).toBeVisible();
});

it.each([
  '/capture',
  '/capture?feature=unknown',
  '/capture/unknown',
  '/capture/OCR',
  '/capture/camera',
  '/capture/voice/extra',
  '/evil/capture/voice',
])(
  'redirects unknown or non-allowlisted target %s to home instead of opening a screen',
  async (url) => {
    await renderRouter(routes, { initialUrl: url });

    expect(screen).toHavePathname('/');
    expect(screen.getByRole('tab', { name: 'Menu' })).toBeSelected();
  },
);

it('returns to the Menu tab after cancelling Voice Capture opened from a deep link', async () => {
  await renderRouter(routes, { initialUrl: capturePath('voice') });

  await fireEvent.press(await screen.findByRole('button', { name: 'Hủy ghi âm' }));

  await waitFor(() => expect(screen).toHavePathname('/'));
  expect(screen.getByRole('tab', { name: 'Menu' })).toBeSelected();
  expect(screen.queryByRole('button', { name: 'Dừng ghi âm' })).toBeNull();
});

it('returns to the Menu tab after closing Voice Capture opened from a deep link', async () => {
  await renderRouter(routes, { initialUrl: capturePath('voice') });

  await fireEvent.press(screen.getByRole('button', { name: 'Đóng ghi âm' }));

  await waitFor(() => expect(screen).toHavePathname('/'));
  expect(screen.getByRole('tab', { name: 'Menu' })).toBeSelected();
});

it('returns home after dismissing Voice Capture opened while the app is running', async () => {
  await renderRouter(routes, { initialUrl: '/savings' });
  expect(screen.getByRole('tab', { name: 'Tiết kiệm' })).toBeSelected();

  await testRouter.push(capturePath('voice'));
  await fireEvent.press(await screen.findByRole('button', { name: 'Hủy ghi âm' }));

  await waitFor(() => expect(screen).toHavePathname('/'));
  expect(screen.getByRole('tab', { name: 'Menu' })).toBeSelected();
});
