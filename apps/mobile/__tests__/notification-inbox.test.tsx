import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import NotificationsRoute from '../app/notifications';
import { GreetingHeader } from '../src/components/dashboard/GreetingHeader';
import { NotificationInboxScreen } from '../src/components/notifications/NotificationInboxScreen';
import { LedgerProvider } from '../src/context/LedgerContext';
import { ThemeProvider, useThemeMode } from '../src/context/ThemeContext';
import {
  buildLiveInboxItems,
  buildNotificationInboxItems,
  countUnreadNotifications,
  filterNotificationItems,
  groupNotificationItems,
  type NotificationInboxItem,
} from '../src/notifications/notificationInbox';
import { darkColors, darkPalette, lightPalette, type ThemePalette } from '../src/theme';

const mockStatusBar = jest.fn();

jest.mock('expo-status-bar', () => ({
  StatusBar: (props: { style?: string }) => {
    mockStatusBar(props);
    return null;
  },
}));

jest.mock('expo-router', () => ({
  useRouter: () => ({
    back: jest.fn(),
    push: jest.fn(),
    replace: jest.fn(),
  }),
}));

function ThemeToggleHelper() {
  const { mode, toggleMode } = useThemeMode();
  return (
    <Pressable testID="theme-toggle" onPress={toggleMode}>
      <Text testID="theme-current-mode">{mode}</Text>
    </Pressable>
  );
}

function expectPaletteStyles(palette: ThemePalette) {
  expect(StyleSheet.flatten(screen.getByTestId('notifications-screen').props.style).backgroundColor).toBe(
    palette.background
  );
  expect(StyleSheet.flatten(screen.getByTestId('notifications-filter-all').props.style).backgroundColor).toBe(
    palette.primaryTint
  );
  expect(StyleSheet.flatten(screen.getByTestId('notifications-filter-unread').props.style).backgroundColor).toBe(
    palette.surface
  );
  expect(
    StyleSheet.flatten(screen.getByTestId('notification-item-notif-ai-summary').props.style).backgroundColor
  ).toBe(palette.surface);
  expect(
    StyleSheet.flatten(screen.getByTestId('notification-item-notif-ai-summary').props.style).borderColor
  ).toBe(palette.primary);
  expect(
    StyleSheet.flatten(screen.getByTestId('notification-badge-notif-ai-summary').props.style).backgroundColor
  ).toBe(palette.primarySoft);
  expect(
    StyleSheet.flatten(screen.getByTestId('notification-unread-dot-notif-ai-summary').props.style)
      .backgroundColor
  ).toBe(palette.primary);
  expect(StyleSheet.flatten(screen.getByRole('header', { name: 'Thông báo' }).props.style).color).toBe(
    palette.text
  );
}

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function getRelativeLuminance([r, g, b]: [number, number, number]): number {
  const linearize = (ch: number) => {
    const s = ch / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

function getContrastRatio(fgHex: string, bgHex: string): number {
  const fgLum = getRelativeLuminance(parseHex(fgHex));
  const bgLum = getRelativeLuminance(parseHex(bgHex));
  return (Math.max(fgLum, bgLum) + 0.05) / (Math.min(fgLum, bgLum) + 0.05);
}

describe('NotificationInboxScreen (Issue #158)', () => {
  it('renders grouped HÔM NAY and HÔM QUA sections with unread indicators', async () => {
    await render(
      <LedgerProvider>
        <NotificationInboxScreen />
      </LedgerProvider>
    );

    expect(screen.getByRole('header', { name: 'Thông báo' })).toBeVisible();
    expect(screen.getByText('HÔM NAY')).toBeVisible();
    expect(screen.getByText('HÔM QUA')).toBeVisible();
    expect(screen.getByText('Trợ lý AI')).toBeVisible();
    expect(screen.getByText('Cảnh báo chi tiêu')).toBeVisible();
    expect(screen.getByText('Mục tiêu Heo đất')).toBeVisible();
    expect(screen.getByText('Bản nháp giao dịch')).toBeVisible();
    expect(screen.getByText('Nhắc nhở')).toBeVisible();
    expect(screen.getByTestId('notification-unread-dot-notif-ai-summary')).toBeTruthy();
    expect(screen.getByTestId('notification-unread-dot-notif-budget-alert')).toBeTruthy();
  });

  it('filters notifications across Chưa đọc, Giao dịch, and AI tabs', async () => {
    await render(
      <LedgerProvider>
        <NotificationInboxScreen />
      </LedgerProvider>
    );

    const allTab = screen.getByTestId('notifications-filter-all');
    expect(allTab.props.accessibilityRole).toBe('tab');
    expect(allTab.props.accessibilityState).toEqual({ selected: true });

    await fireEvent.press(screen.getByTestId('notifications-filter-unread'));
    expect(screen.getByTestId('notifications-filter-unread').props.accessibilityState).toEqual({
      selected: true,
    });
    expect(screen.getByText('Trợ lý AI')).toBeVisible();
    expect(screen.getByText('Cảnh báo chi tiêu')).toBeVisible();
    expect(screen.queryByText('Bản nháp giao dịch')).toBeNull();

    await fireEvent.press(screen.getByTestId('notifications-filter-transaction'));
    expect(screen.getByText('Cảnh báo chi tiêu')).toBeVisible();
    expect(screen.getByText('Bản nháp giao dịch')).toBeVisible();
    expect(screen.queryByText('Mục tiêu Heo đất')).toBeNull();

    await fireEvent.press(screen.getByTestId('notifications-filter-ai'));
    expect(screen.getByText('Trợ lý AI')).toBeVisible();
    expect(screen.getByText('Mục tiêu Heo đất')).toBeVisible();
    expect(screen.getByText('Nhắc nhở')).toBeVisible();
    expect(screen.queryByText('Bản nháp giao dịch')).toBeNull();
  });

  it('marks an item read on press and calls onNavigate', async () => {
    const onNavigate = jest.fn();
    await render(
      <LedgerProvider>
        <NotificationInboxScreen onNavigate={onNavigate} />
      </LedgerProvider>
    );

    expect(screen.getByTestId('notification-unread-dot-notif-ai-summary')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('notification-item-notif-ai-summary'));

    expect(screen.queryByTestId('notification-unread-dot-notif-ai-summary')).toBeNull();
    expect(onNavigate).toHaveBeenCalledWith('/reports');
  });

  it('marks all notifications read and shows empty state when unread filter has none', async () => {
    await render(
      <LedgerProvider>
        <NotificationInboxScreen />
      </LedgerProvider>
    );

    await fireEvent.press(screen.getByTestId('notifications-mark-all-read'));
    const markAll = screen.getByTestId('notifications-mark-all-read');
    expect(markAll).toBeDisabled();
    expect(markAll.props.accessibilityState).toEqual({ disabled: true });

    await fireEvent.press(screen.getByTestId('notifications-filter-unread'));
    expect(screen.getByTestId('notifications-empty-state')).toBeVisible();
  });

  it('renders empty state when initialItems is empty', async () => {
    await render(<NotificationInboxScreen initialItems={[]} />);
    expect(screen.getByTestId('notifications-empty-state')).toBeVisible();
  });

  it('meets >= 48dp minimum touch targets and WCAG 2.1 AA contrast in both palettes', async () => {
    for (const palette of [lightPalette, darkPalette]) {
      expect(getContrastRatio(palette.text, palette.background)).toBeGreaterThanOrEqual(4.5);
      expect(getContrastRatio(palette.text, palette.surface)).toBeGreaterThanOrEqual(4.5);
      expect(getContrastRatio(palette.textSecondary, palette.surface)).toBeGreaterThanOrEqual(4.5);
      expect(getContrastRatio(palette.muted, palette.surface)).toBeGreaterThanOrEqual(4.5);
      expect(getContrastRatio(palette.primary, palette.surface)).toBeGreaterThanOrEqual(4.5);
    }
    expect(getContrastRatio(darkColors.text, darkColors.background)).toBeGreaterThanOrEqual(4.5);

    await render(
      <LedgerProvider>
        <NotificationInboxScreen onBack={jest.fn()} />
      </LedgerProvider>
    );

    for (const testID of [
      'notifications-back-button',
      'notifications-mark-all-read',
      'notifications-filter-all',
      'notifications-filter-unread',
      'notifications-filter-transaction',
      'notifications-filter-ai',
    ]) {
      const style = StyleSheet.flatten(screen.getByTestId(testID).props.style);
      expect(style.minHeight).toBeGreaterThanOrEqual(48);
      expect(style.minWidth).toBeGreaterThanOrEqual(48);
    }
  });

  it('triggers onNotificationsPress from GreetingHeader notification bell', async () => {
    const onNotificationsPress = jest.fn();
    await render(
      <LedgerProvider>
        <GreetingHeader onNotificationsPress={onNotificationsPress} />
      </LedgerProvider>
    );

    const bell = screen.getByTestId('notifications-button');
    const style = StyleSheet.flatten(bell.props.style);
    expect(style.minWidth).toBeGreaterThanOrEqual(48);
    expect(style.minHeight).toBeGreaterThanOrEqual(48);

    await fireEvent.press(bell);
    expect(onNotificationsPress).toHaveBeenCalledTimes(1);
  });

  it('unit-tests pure inbox builders, draft wording, filters, earlier grouping, and unread counter', () => {
    const items = buildNotificationInboxItems({
      availableBalance: 2_500_000,
      todaySpentVnd: 120_000,
      transactions: [
        {
          id: 'tx-1',
          categoryId: 'food',
          amount: 45_000,
          note: 'Cơm tấm',
          date: '2026-12-13',
          time: '12:00',
          createdAt: '2026-12-13T12:00:00Z',
        },
      ],
    });

    const summary = items.find((item) => item.id === 'notif-ai-summary');
    expect(summary?.body).toContain('120.000 ₫');
    expect(summary?.body).toContain('2.500.000 ₫');

    const draft = items.find((item) => item.id === 'notif-tx-auto');
    expect(draft?.body).toContain('chờ bạn xác nhận');
    expect(draft?.body).not.toContain('đã được AI ghi nhận');

    expect(countUnreadNotifications(items)).toBe(2);
    expect(filterNotificationItems(items, 'ai').map((item) => item.id)).toEqual([
      'notif-ai-summary',
      'notif-goal-piggy',
      'notif-evening-reminder',
    ]);

    const extraEarlier: NotificationInboxItem = {
      id: 'notif-old',
      category: 'ai',
      title: 'Tổng kết tuần trước',
      timestampLabel: '01/12',
      body: 'Bạn tiết kiệm được 150.000 ₫.',
      group: 'earlier',
      isUnread: false,
    };
    const grouped = groupNotificationItems([...items, extraEarlier]);
    expect(grouped.map((section) => section.label)).toEqual(['HÔM NAY', 'HÔM QUA', 'TRƯỚC ĐÓ']);
  });

  it('builds live items only from real ledger, goal and planner data', () => {
    const base = {
      today: '2026-12-23', isBudgetAvailable: true, availableBalance: 5_000_000, dailyLimitVnd: 100_000, goal: null, suggestions: [], upcoming: [], transactions: [],
    };
    const tx = (id: string, date: string, amount: number) => ({
      id, date, amount, categoryId: 'food' as const, note: 'Cơm', time: '12:00', createdAt: `${date}T12:00:00Z`,
    });

    const quiet = buildLiveInboxItems(base);
    expect(quiet.map((item) => item.id)).toEqual(['live-summary-2026-12-23', 'live-missing-2026-12-23']);
    expect(buildLiveInboxItems({ ...base, isBudgetAvailable: false })).toEqual([]);
    expect(countUnreadNotifications(quiet)).toBe(0);

    const busy = buildLiveInboxItems({
      ...base,
      transactions: [tx('a', '2026-12-23', 130_000), tx('b', '2026-12-22', 35_000), tx('c', '2026-12-22', 2_000)],
      goal: { title: 'Mua laptop', targetVnd: 15_000_000, savedVnd: 1_200_000 },
    });
    const body = (id: string) => busy.find((item) => item.id === id)?.body;
    expect(body('live-over-2026-12-23')).toContain('30.000 ₫');
    expect(body('live-goal')).toBe('Heo đất đã đạt 8% mục tiêu "Mua laptop", còn 13.800.000 ₫.');
    expect(body('live-yesterday-2026-12-23')).toBe('Bạn đã chi 37.000 ₫ cho 2 khoản.');
  });

  it('adapts surfaces, text, badges, and filter pills to light mode and toggles from dark to light', async () => {
    await render(
      <ThemeProvider initialMode="dark">
        <LedgerProvider>
          <ThemeToggleHelper />
          <NotificationInboxScreen />
        </LedgerProvider>
      </ThemeProvider>
    );

    expect(screen.getByTestId('theme-current-mode')).toHaveTextContent('dark');
    expectPaletteStyles(darkPalette);

    await fireEvent.press(screen.getByTestId('theme-toggle'));

    expect(screen.getByTestId('theme-current-mode')).toHaveTextContent('light');
    expectPaletteStyles(lightPalette);
  });

  it('sets StatusBar style to match the active theme on NotificationsRoute', async () => {
    mockStatusBar.mockClear();

    await render(
      <ThemeProvider initialMode="light">
        <LedgerProvider>
          <NotificationsRoute />
        </LedgerProvider>
      </ThemeProvider>
    );

    expect(mockStatusBar).toHaveBeenLastCalledWith(expect.objectContaining({ style: 'dark' }));

    mockStatusBar.mockClear();

    await render(
      <ThemeProvider initialMode="dark">
        <LedgerProvider>
          <NotificationsRoute />
        </LedgerProvider>
      </ThemeProvider>
    );

    expect(mockStatusBar).toHaveBeenLastCalledWith(expect.objectContaining({ style: 'light' }));
  });
});
