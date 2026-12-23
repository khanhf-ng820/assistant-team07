import { fireEvent, render, screen } from '@testing-library/react-native';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { StyleSheet } from 'react-native';
import type { HttpTransport } from '../src/api/transport';
import { AuthProvider } from '../src/auth/AuthContext';
import { ThemeToggleButton } from '../src/components/ThemeToggleButton';
import { GreetingHeader } from '../src/components/dashboard/GreetingHeader';
import { ManualEntryModal } from '../src/components/manual-entry/ManualEntryModal';
import { LedgerProvider } from '../src/context/LedgerContext';
import { ThemeProvider, type ThemeStorage } from '../src/context/ThemeContext';
import { HabitPrompt } from '../src/habits/HabitPrompt';
import { readHabitReminders, scheduleHabitReminder, setHabitReminders } from '../src/habits/reminders';
import { createCarentaRuntime } from '../src/runtime/carentaRuntime';
import { colors, darkPalette, getComponentColors, lightPalette } from '../src/theme';

let mockPathname = '/stats';
jest.mock('expo-router', () => ({
  usePathname: () => mockPathname,
}));

beforeEach(() => {
  mockPathname = '/stats';
});
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  scheduleNotificationAsync: jest.fn(),
  cancelScheduledNotificationAsync: jest.fn(),
  setNotificationChannelAsync: jest.fn(),
  AndroidImportance: { DEFAULT: 3 },
  SchedulableTriggerInputTypes: { DATE: 'date' },
}));
jest.mock('expo-secure-store', () => {
  const values = new Map<string, string>();
  return {
    getItemAsync: jest.fn(async (key: string) => values.get(key) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string) => { values.set(key, value); }),
    deleteItemAsync: jest.fn(async (key: string) => { values.delete(key); }),
  };
});

const suggestion = {
  id: 'a'.repeat(64), date: '2026-11-26', amount: 30_000,
  category: 'food', note: 'Trà sữa', confidence: 0.8, matching_days: 5,
};
const transaction = {
  id: 'expense-1', kind: 'expense', amount: 30_000, category: 'food', date: suggestion.date,
  note: suggestion.note, idempotency_key: 'habit-1', created_at: '2026-11-26T10:20:00Z',
};
const permission = (granted: boolean) =>
  ({ granted, canAskAgain: true }) as Notifications.NotificationPermissionsStatus;

function withAccountReads(send: HttpTransport['send']): HttpTransport['send'] {
  return async (request) => {
    if (request.method === 'GET' && /\/(budget\/summary|goal|transactions)$/.test(request.url)) {
      return { status: 404, ok: false, body: { ok: false } };
    }
    return send(request);
  };
}

it('does not fetch habit suggestions on / and refreshes when /stats is active', async () => {
  const send = jest.fn<ReturnType<HttpTransport['send']>, Parameters<HttpTransport['send']>>(
    async () => ({ status: 200, ok: true, body: { ok: true, data: { suggestion } } })
  );
  const runtime = createCarentaRuntime({
    apiBaseUrl: 'http://example.test', authMode: { kind: 'local_dev' }, httpTransport: { send: withAccountReads(send) },
  });

  mockPathname = '/';
  const view = await render(<AuthProvider runtime={runtime}><LedgerProvider><HabitPrompt /></LedgerProvider></AuthProvider>);
  expect(send).not.toHaveBeenCalled();
  expect(screen.queryByText('Trà sữa · Ăn uống')).toBeNull();

  mockPathname = '/stats';
  await view.rerender(<AuthProvider runtime={runtime}><LedgerProvider><HabitPrompt /></LedgerProvider></AuthProvider>);
  expect(await screen.findByText('Trà sữa · Ăn uống')).toBeVisible();
  expect(send).toHaveBeenCalledTimes(1);
});

it('shows an unreadable reminder preference as unavailable and lets the student retry', async () => {
  const runtime = createCarentaRuntime({
    apiBaseUrl: 'http://example.test', authMode: { kind: 'local_dev' },
    httpTransport: { send: async () => ({ status: 200, ok: true, body: { ok: true, data: { suggestion: null } } }) },
  });
  jest.mocked(SecureStore.getItemAsync).mockRejectedValueOnce(new Error('store locked'));
  await render(<AuthProvider runtime={runtime}><LedgerProvider><HabitPrompt /></LedgerProvider></AuthProvider>);

  expect(await screen.findByText('Không thể đọc cài đặt nhắc nhở.')).toBeVisible();
  expect(screen.queryByRole('switch', { name: 'Nhắc gợi ý thói quen' })).toBeNull();
  expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Thử đọc lại' }));
  expect(await screen.findByRole('switch', { name: 'Nhắc gợi ý thói quen' })).toBeVisible();
});

it('resubmits a large manual expense only after confirmation and keeps the original key', async () => {
  const send = jest.fn<ReturnType<HttpTransport['send']>, Parameters<HttpTransport['send']>>()
    .mockResolvedValueOnce({ status: 422, ok: false, body: { ok: true, data: { error: { code: 'LARGE_AMOUNT_CONFIRMATION_REQUIRED', message: 'Confirm.' } } } })
    .mockResolvedValueOnce({ status: 201, ok: true, body: { ok: true, data: { ...transaction, amount: 5_000_000 } } });
  const runtime = createCarentaRuntime({
    apiBaseUrl: 'http://example.test', authMode: { kind: 'local_dev' }, httpTransport: { send: withAccountReads(send) },
  });
  const onClose = jest.fn();
  await render(<AuthProvider runtime={runtime}><LedgerProvider><ManualEntryModal visible onClose={onClose} /></LedgerProvider></AuthProvider>);
  for (const digit of ['5', '000', '000']) {
    await fireEvent.press(screen.getByTestId(`numpad-key-${digit}`));
  }
  await fireEvent.press(screen.getByTestId('submit-expense-button'));
  expect(send).toHaveBeenCalledTimes(1);
  expect(onClose).not.toHaveBeenCalled();
  await fireEvent.press(await screen.findByRole('button', { name: 'Xác nhận lưu khoản chi lớn' }));

  const [first, second] = send.mock.calls.map(([request]) => request.body);
  expect(first).not.toHaveProperty('confirm_large_amount');
  expect(second).toEqual({ ...(first as object), confirm_large_amount: true });
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('previews the purchase and writes only after explicit approval', async () => {
  let confirmed = false;
  const send = jest.fn<ReturnType<HttpTransport['send']>, Parameters<HttpTransport['send']>>(async ({ url }) => {
    if (url.endsWith('/confirm')) {
      confirmed = true;
      return { status: 200, ok: true, body: { ok: true, data: transaction } };
    }
    return { status: 200, ok: true, body: { ok: true, data: { suggestion: confirmed ? null : suggestion } } };
  });
  const runtime = createCarentaRuntime({
    apiBaseUrl: 'http://example.test', authMode: { kind: 'local_dev' }, httpTransport: { send: withAccountReads(send) },
  });
  await render(
    <AuthProvider runtime={runtime}>
      <LedgerProvider>
        <HabitPrompt />
        <GreetingHeader userName="Minh" />
        <ManualEntryModal />
      </LedgerProvider>
    </AuthProvider>
  );
  await screen.findByText('Trà sữa · Ăn uống');
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][0].method).toBe('GET');
  await fireEvent.press(screen.getByRole('button', { name: 'Chỉnh sửa' }));
  expect(screen.getByDisplayValue('Trà sữa')).toBeVisible();
  expect(screen.getByTestId('amount-display-value')).toHaveTextContent('30.000');
  await fireEvent.press(screen.getByTestId('manual-entry-back'));
  expect(send).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByRole('button', { name: 'Duyệt 1 chạm' }));
  expect(await screen.findByText('Đã ghi khoản chi 30.000 ₫.')).toBeTruthy();
  expect(screen.getByTestId('balance-amount-display')).toHaveTextContent('4.470.000 ₫');
  expect(screen.queryByRole('button', { name: 'Duyệt 1 chạm' })).toBeNull();
  expect(send.mock.calls.filter(([request]) => request.method === 'POST')).toHaveLength(1);
});

it('saves manual entries through the same API and reuses the key after an uncertain response', async () => {
  const send = jest.fn<ReturnType<HttpTransport['send']>, Parameters<HttpTransport['send']>>()
    .mockResolvedValueOnce({ status: 503, ok: false, body: { ok: false } })
    .mockResolvedValueOnce({ status: 201, ok: true, body: { ok: true, data: transaction } });
  const runtime = createCarentaRuntime({
    apiBaseUrl: 'http://example.test', authMode: { kind: 'local_dev' }, httpTransport: { send: withAccountReads(send) },
  });
  const onClose = jest.fn();
  await render(
    <AuthProvider runtime={runtime}>
      <LedgerProvider><ManualEntryModal visible onClose={onClose} /></LedgerProvider>
    </AuthProvider>
  );
  for (const digit of ['4', '5', '000']) {
    await fireEvent.press(screen.getByTestId(`numpad-key-${digit}`));
  }
  await fireEvent.changeText(screen.getByTestId('manual-entry-note-input'), 'Trà sữa');
  await fireEvent.press(screen.getByTestId('submit-expense-button'));
  expect(await screen.findByText('Máy chủ đang bận, vui lòng thử lại sau.')).toBeTruthy();
  expect(onClose).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('submit-expense-button'));
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[1][0]).toEqual(expect.objectContaining({
    url: 'http://example.test/api/v1/transactions',
    method: 'POST',
    body: send.mock.calls[0][0].body,
  }));
});

it('deduplicates opted-in reminders per account and reschedules after an explicit re-enable', async () => {
  jest.useFakeTimers().setSystemTime(new Date('2026-11-26T09:00:00Z'));
  try {
    jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue(permission(true));
    expect(await readHabitReminders('student-1')).toBe(false);
    await scheduleHabitReminder('student-1', suggestion.date);
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(await setHabitReminders('student-1', true)).toBe(true);
    await Promise.all([
      scheduleHabitReminder('student-1', suggestion.date),
      scheduleHabitReminder('student-1', suggestion.date),
    ]);
    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledWith(expect.objectContaining({
      content: {
        title: 'CARENTA',
        body: 'Bạn có gợi ý thói quen mới. Mở ứng dụng để kiểm tra.',
        data: { kind: 'carenta-habit' },
      },
      trigger: expect.objectContaining({ date: new Date('2026-11-26T11:00:00Z'), delivery: 'bestEffort' }),
    }));
    expect(await setHabitReminders('student-1', false)).toBe(false);
    expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledTimes(2);
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith('habit.enabled.student-1', 'false');
    expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith('habit.last-scheduled-date.student-1');
    await setHabitReminders('student-1', true);
    await scheduleHabitReminder('student-1', suggestion.date);
    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(2);
    await setHabitReminders('student-other', true);
    await scheduleHabitReminder('student-other', suggestion.date);
    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(3);
  } finally {
    jest.useRealTimers();
  }
});

it('keeps reminders disabled when the user declines the permission prompt', async () => {
  jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue(permission(false));
  jest.mocked(Notifications.requestPermissionsAsync).mockResolvedValue(permission(false));
  expect(await setHabitReminders('student-2', true)).toBe(false);
  expect(await readHabitReminders('student-2')).toBe(false);
  expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
});

const noopThemeStorage: ThemeStorage = {
  getMode: async () => null,
  setMode: async () => {},
};

it('surfaces a failed schedule-marker read without sending another reminder', async () => {
  jest.useFakeTimers().setSystemTime(new Date('2026-11-26T09:00:00Z'));
  try {
    jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue(permission(true));
    jest.mocked(SecureStore.getItemAsync).mockResolvedValueOnce('true').mockRejectedValueOnce(new Error('store locked'));
    await expect(scheduleHabitReminder('student-3', suggestion.date)).rejects.toMatchObject({ code: 'STORAGE_READ_FAILED' });
    expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

it('adapts habit suggestion card, buttons, and preference switch to dark mode and updates at runtime', async () => {
  const darkColors = getComponentColors(darkPalette);
  const runtime = createCarentaRuntime({
    apiBaseUrl: 'http://example.test',
    authMode: { kind: 'local_dev' },
    httpTransport: {
      send: async () => ({ status: 200, ok: true, body: { ok: true, data: { suggestion } } }),
    },
  });

  await render(
    <AuthProvider runtime={runtime}>
      <ThemeProvider initialMode="dark" storage={noopThemeStorage}>
        <LedgerProvider>
          <ThemeToggleButton />
          <HabitPrompt />
        </LedgerProvider>
      </ThemeProvider>
    </AuthProvider>
  );

  await screen.findByText('Trà sữa · Ăn uống');
  const reminderSwitch = await screen.findByRole('switch', { name: 'Nhắc gợi ý thói quen' });

  const card = screen.getByTestId('habit-prompt-card');
  expect(StyleSheet.flatten(card.props.style)).toMatchObject({
    backgroundColor: darkColors.surface,
    borderColor: darkColors.border,
  });
  expect(StyleSheet.flatten(screen.getByText('Gợi ý khoản chi hôm nay').props.style).color).toBe(
    darkColors.primaryDark
  );
  expect(StyleSheet.flatten(screen.getByText('30.000 ₫').props.style).color).toBe(darkColors.text);
  expect(StyleSheet.flatten(screen.getByText('Trà sữa · Ăn uống').props.style).color).toBe(
    darkColors.text
  );
  expect(StyleSheet.flatten(screen.getByText(/Lặp lại 5\/7 ngày/).props.style).color).toBe(
    darkColors.muted
  );

  const primaryButton = screen.getByRole('button', { name: 'Duyệt 1 chạm' });
  expect(StyleSheet.flatten(primaryButton.props.style).backgroundColor).toBe(
    darkColors.primaryButton
  );
  expect(StyleSheet.flatten(screen.getByText('Duyệt 1 chạm').props.style).color).toBe(
    darkColors.surface
  );
  expect(StyleSheet.flatten(screen.getByText('Chỉnh sửa').props.style).color).toBe(
    darkColors.muted
  );
  expect(StyleSheet.flatten(screen.getByText('Bỏ qua').props.style).color).toBe(darkColors.muted);
  expect(reminderSwitch.props.tintColor).toBe(darkColors.borderStrong);
  expect(reminderSwitch.props.onTintColor).toBe(darkColors.primary);
  // The knob stays white: in the card's own dark color it would disappear.
  expect(reminderSwitch.props.thumbTintColor).toBe('#FFFFFF');

  // Switch to light mode at runtime without remounting
  await fireEvent.press(screen.getByTestId('theme-toggle-button'));

  expect(StyleSheet.flatten(screen.getByTestId('habit-prompt-card').props.style)).toMatchObject({
    backgroundColor: lightPalette.surface,
    borderColor: colors.border,
  });
  expect(
    StyleSheet.flatten(screen.getByRole('button', { name: 'Duyệt 1 chạm' }).props.style)
      .backgroundColor
  ).toBe(colors.primaryButton);
  expect(StyleSheet.flatten(screen.getByText('Duyệt 1 chạm').props.style).color).toBe(
    colors.surface
  );
  expect(StyleSheet.flatten(screen.getByText('Trà sữa · Ăn uống').props.style).color).toBe(
    colors.text
  );
  const lightSwitch = screen.getByRole('switch', { name: 'Nhắc gợi ý thói quen' });
  expect(lightSwitch.props.tintColor).toBe(colors.borderStrong);
  expect(lightSwitch.props.onTintColor).toBe(colors.primary);
  expect(lightSwitch.props.thumbTintColor).toBe(colors.surface);
});

it('renders unreadable reminder retry state with dark-mode surface and readable text', async () => {
  const darkColors = getComponentColors(darkPalette);
  const runtime = createCarentaRuntime({
    apiBaseUrl: 'http://example.test',
    authMode: { kind: 'local_dev' },
    httpTransport: {
      send: async () => ({ status: 200, ok: true, body: { ok: true, data: { suggestion: null } } }),
    },
  });
  jest.mocked(SecureStore.getItemAsync).mockRejectedValueOnce(new Error('store locked'));

  await render(
    <AuthProvider runtime={runtime}>
      <ThemeProvider initialMode="dark" storage={noopThemeStorage}>
        <LedgerProvider>
          <HabitPrompt />
        </LedgerProvider>
      </ThemeProvider>
    </AuthProvider>
  );

  const alertText = await screen.findByText('Không thể đọc cài đặt nhắc nhở.');
  expect(StyleSheet.flatten(screen.getByTestId('habit-prompt-card').props.style)).toMatchObject({
    backgroundColor: darkColors.surface,
    borderColor: darkColors.border,
  });
  expect(StyleSheet.flatten(alertText.props.style).color).toBe(darkColors.muted);
  expect(StyleSheet.flatten(screen.getByText('Thử đọc lại').props.style).color).toBe(
    darkColors.muted
  );
});
