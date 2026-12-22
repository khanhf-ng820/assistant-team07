import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';
import { AppState, AppStateStatus, Pressable, StyleSheet, Text } from 'react-native';
import { ThemeToggleButton } from '../src/components/ThemeToggleButton';
import { DayTransactionsSheet } from '../src/components/calendar/DayTransactionsSheet';
import { ManualEntryModal } from '../src/components/manual-entry/ManualEntryModal';
import { BudgetRecoveryModal } from '../src/components/notifications/BudgetRecoveryModal';
import { NotificationSettingsModal } from '../src/components/notifications/NotificationSettingsModal';
import { ProactiveAlertBannerList } from '../src/components/notifications/ProactiveAlertBannerList';
import { LedgerProvider, useLedger } from '../src/context/LedgerContext';
import { NotificationProvider, useNotifications } from '../src/context/NotificationContext';
import { ThemeProvider, type ThemeStorage } from '../src/context/ThemeContext';
import {
  EVENING_CHECKIN_MESSAGE,
  EVENING_CHECKIN_TITLE,
  GENERIC_SCHEDULED_REMINDER_BODY,
  OVERSPENDING_ALERT_TITLE,
  OVERSPENDING_PRIVATE_PUSH_MESSAGE,
  ReminderPreferences,
  ServerBudgetRecoveryInput,
} from '../src/notifications/alertEngine';
import {
  NotificationAdapter,
  NotificationResponseEvent,
  ReminderPreferencesStorage,
  ReminderStorageError,
} from '../src/notifications/localNotifications';
import { colors, darkPalette, getComponentColors, type ThemeMode } from '../src/theme';

function createMemoryStorage(
  initial: ReminderPreferences | null = null
): ReminderPreferencesStorage {
  let stored = initial;
  return {
    load: jest.fn(async () => stored),
    save: jest.fn(async (prefs: ReminderPreferences) => {
      stored = prefs;
    }),
  };
}

function createMockAdapter(
  overrides: Partial<NotificationAdapter> = {}
): {
  adapter: NotificationAdapter;
  emitResponse: (event: NotificationResponseEvent) => void;
} {
  let responseListener: ((event: NotificationResponseEvent) => void) | null = null;

  const adapter: NotificationAdapter = {
    getPermissions: jest.fn(async () => ({ outcome: 'granted' as const, canAskAgain: true })),
    requestPermissions: jest.fn(async () => ({ outcome: 'granted' as const, canAskAgain: true })),
    configureAndroidChannel: jest.fn(async () => {}),
    presentLocalNotification: jest.fn(async () => 'notif-1'),
    scheduleDailyCheckInReminder: jest.fn(async () => 'daily-1'),
    cancelScheduledNotification: jest.fn(async () => {}),
    subscribeNotificationResponse: jest.fn((listener) => {
      responseListener = listener;
      return () => {
        responseListener = null;
      };
    }),
    openSettings: jest.fn(async () => true),
    ...overrides,
  };

  return {
    adapter,
    emitResponse: (event) => {
      responseListener?.(event);
    },
  };
}

function HarnessControls() {
  const { setSelectedDate, addTransaction } = useLedger();
  const { lastPushDispatch } = useNotifications();

  return (
    <>
      <Text testID="last-push-body">{lastPushDispatch?.payload.body ?? 'none'}</Text>
      <Pressable
        testID="select-day-9"
        onPress={() => setSelectedDate('2024-07-09')}
      >
        <Text>Day 9</Text>
      </Pressable>
      <Pressable
        testID="select-empty-day-16"
        onPress={() => setSelectedDate('2024-07-16')}
      >
        <Text>Day 16</Text>
      </Pressable>
      <Pressable
        testID="log-income-on-day-16"
        onPress={() =>
          addTransaction({
            amount: 500000,
            kind: 'income',
            categoryId: 'other',
            note: 'Được tặng',
            date: '2024-07-16',
            time: '18:00',
          })
        }
      >
        <Text>Add 500k income on Day 16</Text>
      </Pressable>
      <Pressable
        testID="log-overspending-on-day-9"
        onPress={() =>
          addTransaction({
            amount: 165000,
            categoryId: 'food',
            note: 'Bữa tối phát sinh',
            date: '2024-07-09',
            time: '19:30',
          })
        }
      >
        <Text>Add 165k on Day 9</Text>
      </Pressable>
      <Pressable
        testID="log-expense-on-day-16"
        onPress={() =>
          addTransaction({
            amount: 35000,
            categoryId: 'food',
            note: 'Bánh mì tối',
            date: '2024-07-16',
            time: '20:15',
          })
        }
      >
        <Text>Add 35k on Day 16</Text>
      </Pressable>
    </>
  );
}

const DEFAULT_TEST_NOW = () => new Date('2024-07-10T20:15:00+07:00');

const noopThemeStorage: ThemeStorage = {
  getMode: async () => null,
  setMode: async () => {},
};

function TestApp({
  adapter,
  storage,
  nowProvider = DEFAULT_TEST_NOW,
  serverBudgetSummary,
  initialThemeMode,
  showThemeToggle = false,
}: {
  adapter: NotificationAdapter;
  storage?: ReminderPreferencesStorage;
  nowProvider?: () => Date;
  serverBudgetSummary?: ServerBudgetRecoveryInput | null;
  initialThemeMode?: ThemeMode;
  showThemeToggle?: boolean;
}) {
  const resolvedStorage = React.useMemo(
    () => storage ?? createMemoryStorage(),
    [storage]
  );

  const appTree = (
    <LedgerProvider initialDate="2024-07-10">
      <NotificationProvider
        adapter={adapter}
        preferencesStorage={resolvedStorage}
        nowProvider={nowProvider}
        serverBudgetSummary={serverBudgetSummary}
      >
        {showThemeToggle ? <ThemeToggleButton /> : null}
        <HarnessControls />
        <ProactiveAlertBannerList />
        <BudgetRecoveryModal />
        <NotificationSettingsModal />
        <DayTransactionsSheet />
        <ManualEntryModal />
      </NotificationProvider>
    </LedgerProvider>
  );

  if (initialThemeMode) {
    return (
      <ThemeProvider initialMode={initialThemeMode} storage={noopThemeStorage}>
        {appTree}
      </ThemeProvider>
    );
  }

  return appTree;
}

describe('Phase 3 proactive push notifications & overspending alert UI', () => {
  it('shows overspending banner on overspent day and opens read-only BudgetRecoveryModal', async () => {
    const { adapter } = createMockAdapter();

    await render(<TestApp adapter={adapter} />);

    // Day 10 fixture spends 290,000 vs 280,000 limit => 10,000 over
    expect(await screen.findByTestId('alert-banner-overspending')).toBeVisible();
    expect(screen.getByTestId('alert-message-overspending')).toHaveTextContent(
      'Cảnh cáo vung tay quá trớn: Hôm nay bạn đã vượt hạn mức 10.000đ!'
    );

    await fireEvent.press(screen.getByTestId('alert-primary-action-overspending'));
    expect(screen.getByTestId('budget-recovery-modal')).toBeVisible();
    expect(screen.getByTestId('recovery-overspent-amount')).toHaveTextContent('10.000 ₫');

    // Navigate from recovery preview to DayTransactionsSheet
    await fireEvent.press(screen.getByTestId('recovery-view-transactions-button'));
    expect(screen.queryByTestId('budget-recovery-modal')).toBeNull();
    expect(screen.getByTestId('day-transactions-modal')).toBeVisible();
  });

  it('dispatches exact 45.000đ local push notification when confirmed expense exceeds daily budget limit', async () => {
    const { adapter } = createMockAdapter();
    const storage = createMemoryStorage({
      enabled: true,
      eveningHour: 20,
      eveningMinute: 0,
      overspendingAlertsEnabled: true,
      hideAmountOnPush: false,
    });

    await render(<TestApp adapter={adapter} storage={storage} />);

    // Select Day 9 (160,000 spent vs 280,000 limit => 120,000 remaining)
    await fireEvent.press(screen.getByTestId('select-day-9'));
    await waitFor(() => {
      expect(screen.queryByTestId('alert-banner-overspending')).toBeNull();
    });

    // Adding 165,000 pushes Day 9 to 325,000 => 45,000đ over 280,000 limit
    await fireEvent.press(screen.getByTestId('log-overspending-on-day-9'));

    await waitFor(() => {
      expect(screen.getByTestId('alert-message-overspending')).toHaveTextContent(
        'Cảnh cáo vung tay quá trớn: Hôm nay bạn đã vượt hạn mức 45.000đ!'
      );
    });

    await waitFor(() => {
      expect(adapter.presentLocalNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          body: 'Cảnh cáo vung tay quá trớn: Hôm nay bạn đã vượt hạn mức 45.000đ!',
          data: expect.objectContaining({
            kind: 'overspending',
            actionTarget: 'open_budget_recovery',
            date: '2024-07-09',
          }),
        })
      );
    });
  });

  it('surfaces evening check-in banner & push when no expenses logged, then cancels reminder on entry', async () => {
    const { adapter } = createMockAdapter({
      presentLocalNotification: jest.fn(async () => 'evening-notif-16'),
    });
    const storage = createMemoryStorage({
      enabled: true,
      eveningHour: 20,
      eveningMinute: 0,
      overspendingAlertsEnabled: true,
      hideAmountOnPush: false,
    });

    await render(<TestApp adapter={adapter} storage={storage} />);

    // Day 16 has zero transactions and mock clock is 20:15 >= 20:00
    await fireEvent.press(screen.getByTestId('select-empty-day-16'));

    await waitFor(() => {
      expect(screen.getByTestId('alert-banner-evening_checkin')).toBeVisible();
    });
    expect(screen.getByTestId('alert-message-evening_checkin')).toHaveTextContent(
      EVENING_CHECKIN_MESSAGE
    );

    await waitFor(() => {
      expect(adapter.presentLocalNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          body: EVENING_CHECKIN_MESSAGE,
          data: expect.objectContaining({
            kind: 'evening_checkin',
            actionTarget: 'open_manual_entry',
            date: '2024-07-16',
          }),
        })
      );
    });

    // Recording an income-only entry keeps evening check-in active and does not cancel reminder
    await fireEvent.press(screen.getByTestId('log-income-on-day-16'));
    expect(screen.getByTestId('alert-banner-evening_checkin')).toBeVisible();
    expect(adapter.cancelScheduledNotification).not.toHaveBeenCalled();

    // Recording an expense clears the evening alert and cancels same-day notification
    await fireEvent.press(screen.getByTestId('log-expense-on-day-16'));

    await waitFor(() => {
      expect(screen.queryByTestId('alert-banner-evening_checkin')).toBeNull();
    });
    await waitFor(() => {
      expect(adapter.cancelScheduledNotification).toHaveBeenCalledWith('evening-notif-16');
    });
  });

  it('handles opt-in settings scheduling, blocked OS settings fallback, and AppState resume', async () => {
    let appStateHandler: ((state: AppStateStatus) => void) | undefined;
    const appStateSpy = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, listener) => {
        appStateHandler = listener;
        return { remove: jest.fn() };
      });

    const getPermissions = jest
      .fn()
      .mockResolvedValueOnce({ outcome: 'blocked', canAskAgain: false })
      .mockResolvedValueOnce({ outcome: 'granted', canAskAgain: true });
    const requestPermissions = jest
      .fn()
      .mockResolvedValueOnce({ outcome: 'blocked', canAskAgain: false })
      .mockResolvedValueOnce({ outcome: 'granted', canAskAgain: true });

    const { adapter } = createMockAdapter({
      getPermissions,
      requestPermissions,
    });
    const storage = createMemoryStorage();

    await render(<TestApp adapter={adapter} storage={storage} />);

    await fireEvent.press(screen.getByTestId('open-notification-settings-button'));
    expect(screen.getByTestId('notification-settings-modal')).toBeVisible();
    expect(screen.getByText(new RegExp(GENERIC_SCHEDULED_REMINDER_BODY))).toBeTruthy();

    // Blocked permission shows OS settings button and keeps opt-in disabled
    expect(screen.getByTestId('notification-open-os-settings-button')).toBeVisible();
    await fireEvent.press(screen.getByTestId('toggle-notifications-button'));
    await waitFor(() => {
      expect(screen.getByTestId('toggle-notifications-button')).toHaveTextContent(/Đang tắt/);
    });

    await fireEvent.press(screen.getByTestId('notification-open-os-settings-button'));
    expect(adapter.openSettings).toHaveBeenCalledTimes(1);

    await act(async () => {
      appStateHandler?.('active');
    });

    await waitFor(() => {
      expect(screen.getByTestId('notification-permission-status')).toHaveTextContent(
        /Đã cấp quyền thông báo/
      );
    });

    // Enable notifications & update reminder time to 21:00
    await fireEvent.press(screen.getByTestId('toggle-notifications-button'));
    await waitFor(() => {
      expect(adapter.scheduleDailyCheckInReminder).toHaveBeenCalledWith(20, 0);
    });

    await fireEvent.press(screen.getByTestId('preset-time-21:00'));
    await waitFor(() => {
      expect(adapter.scheduleDailyCheckInReminder).toHaveBeenLastCalledWith(21, 0);
    });

    // Test manual trigger button dispatches local push safely
    await fireEvent.press(screen.getByTestId('test-overspending-push-button'));
    await waitFor(() => {
      expect(adapter.presentLocalNotification).toHaveBeenCalled();
    });

    appStateSpy.mockRestore();
  });

  it('routes allowlisted notification tap responses and ignores unknown targets', async () => {
    const { adapter, emitResponse } = createMockAdapter();

    await render(<TestApp adapter={adapter} />);

    await act(async () => {
      emitResponse({ actionTarget: null, alertId: 'malicious' });
    });
    expect(screen.queryByTestId('budget-recovery-modal')).toBeNull();
    expect(screen.queryByTestId('manual-entry-modal')).toBeNull();

    await act(async () => {
      emitResponse({ actionTarget: 'open_budget_recovery', alertId: 'a1' });
    });
    expect(screen.getByTestId('budget-recovery-modal')).toBeVisible();

    await act(async () => {
      emitResponse({ actionTarget: 'open_manual_entry', alertId: 'a2' });
    });
    expect(screen.queryByTestId('budget-recovery-modal')).toBeNull();
    expect(screen.getByText('Thêm khoản chi')).toBeVisible();
  });

  it('allows dismissing an active alert banner without mutating ledger data', async () => {
    const { adapter } = createMockAdapter();

    await render(<TestApp adapter={adapter} />);
    expect(await screen.findByTestId('alert-banner-overspending')).toBeVisible();

    await fireEvent.press(screen.getByTestId('alert-dismiss-overspending'));
    expect(screen.queryByTestId('alert-banner-overspending')).toBeNull();
  });

  it('re-evaluates evening check-in threshold when returning to foreground', async () => {
    let appStateHandler: ((state: AppStateStatus) => void) | undefined;
    const appStateSpy = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, listener) => {
        appStateHandler = listener;
        return { remove: jest.fn() };
      });

    let currentMockTime = new Date('2024-07-16T19:55:00+07:00');
    const { adapter } = createMockAdapter();

    await render(<TestApp adapter={adapter} nowProvider={() => currentMockTime} />);
    await fireEvent.press(screen.getByTestId('select-empty-day-16'));

    expect(screen.queryByTestId('alert-banner-evening_checkin')).toBeNull();

    // Advance wall-clock past 20:00 and resume app to foreground
    currentMockTime = new Date('2024-07-16T20:05:00+07:00');
    await act(async () => {
      appStateHandler?.('active');
    });

    expect(await screen.findByTestId('alert-banner-evening_checkin')).toBeVisible();
    appStateSpy.mockRestore();
  });

  it('dispatches overspending push for cross-date confirmed transaction even while viewing another day', async () => {
    const { adapter } = createMockAdapter();
    const storage = createMemoryStorage({
      enabled: true,
      eveningHour: 20,
      eveningMinute: 0,
      overspendingAlertsEnabled: true,
      hideAmountOnPush: false,
    });

    await render(<TestApp adapter={adapter} storage={storage} />);

    // Keep selectedDate on Day 10 while adding an overspending transaction for Day 9
    await fireEvent.press(screen.getByTestId('log-overspending-on-day-9'));

    await waitFor(() => {
      expect(adapter.presentLocalNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          body: 'Cảnh cáo vung tay quá trớn: Hôm nay bạn đã vượt hạn mức 45.000đ!',
          data: expect.objectContaining({
            kind: 'overspending',
            date: '2024-07-09',
          }),
        })
      );
    });
  });

  it('surfaces Vietnamese feedback on denied permission and guards concurrent toggle taps', async () => {
    let resolvePrompt!: (res: { outcome: 'denied'; canAskAgain: boolean }) => void;
    const requestPermissions = jest.fn(
      () =>
        new Promise<{ outcome: 'denied'; canAskAgain: boolean }>((resolve) => {
          resolvePrompt = resolve;
        })
    );
    const { adapter } = createMockAdapter({
      getPermissions: jest.fn(async () => ({ outcome: 'denied' as const, canAskAgain: true })),
      requestPermissions,
    });

    await render(<TestApp adapter={adapter} />);
    await fireEvent.press(screen.getByTestId('open-notification-settings-button'));

    // Rapid double-tap should trigger only a single OS permission request
    await fireEvent.press(screen.getByTestId('toggle-notifications-button'));
    await fireEvent.press(screen.getByTestId('toggle-notifications-button'));
    expect(requestPermissions).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolvePrompt({ outcome: 'denied', canAskAgain: true });
    });

    expect(await screen.findByTestId('notification-settings-error')).toHaveTextContent(
      /Bạn chưa cấp quyền thông báo/
    );
  });

  it('hides exact VND amount on lock-screen push when hideAmountOnPush is enabled while keeping in-app banner exact', async () => {
    const { adapter } = createMockAdapter();
    const storage = createMemoryStorage({
      enabled: true,
      eveningHour: 20,
      eveningMinute: 0,
      overspendingAlertsEnabled: true,
      hideAmountOnPush: false,
    });

    await render(<TestApp adapter={adapter} storage={storage} />);

    // Enable lock-screen amount hiding inside NotificationSettingsModal
    await fireEvent.press(screen.getByTestId('open-notification-settings-button'));
    await fireEvent.press(screen.getByTestId('toggle-hide-amount-push-button'));
    await waitFor(() => {
      expect(screen.getByTestId('toggle-hide-amount-push-button')).toHaveTextContent(/Đang ẩn/);
    });
    await fireEvent.press(screen.getByTestId('notification-settings-close'));

    // Trigger overspending on Day 9
    await fireEvent.press(screen.getByTestId('select-day-9'));
    await fireEvent.press(screen.getByTestId('log-overspending-on-day-9'));

    await waitFor(() => {
      expect(adapter.presentLocalNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          body: OVERSPENDING_PRIVATE_PUSH_MESSAGE,
        })
      );
    });
    // Unlocked in-app banner still shows exact VND amount
    expect(screen.getByTestId('alert-message-overspending')).toHaveTextContent(/45\.000đ/);
  });

  it('uses server /budget/summary subsequent_daily_budget in BudgetRecoveryModal when provided', async () => {
    const { adapter } = createMockAdapter();

    await render(
      <TestApp
        adapter={adapter}
        serverBudgetSummary={{
          daily_budget: 280000,
          spent_today: 290000,
          overspent_amount_today: 10000,
          days_remaining: 21,
          subsequent_daily_budget: 279500,
        }}
      />
    );

    await fireEvent.press(await screen.findByTestId('alert-primary-action-overspending'));
    expect(screen.getByTestId('budget-recovery-modal')).toBeVisible();
    expect(screen.getByTestId('recovery-adjusted-allowance')).toHaveTextContent('279.500 ₫');
    expect(screen.getByTestId('recovery-source-label')).toHaveTextContent(
      'Nguồn tính toán: /budget/summary'
    );
  });

  it('reconciles and cancels persisted daily reminder IDs across app restarts and opt-out', async () => {
    const activeNativeSchedules = new Set<string>();
    let seq = 0;

    const makeSessionAdapter = () =>
      createMockAdapter({
        scheduleDailyCheckInReminder: jest.fn(async () => {
          seq += 1;
          const id = `daily-${seq}`;
          activeNativeSchedules.add(id);
          return id;
        }),
        cancelScheduledNotification: jest.fn(async (id: string) => {
          activeNativeSchedules.delete(id);
        }),
      });

    const storage = createMemoryStorage();

    // Session 1: User opts into daily reminders -> schedules daily-1
    const session1 = makeSessionAdapter();
    const firstRender = await render(<TestApp adapter={session1.adapter} storage={storage} />);
    await fireEvent.press(screen.getByTestId('open-notification-settings-button'));
    await fireEvent.press(screen.getByTestId('toggle-notifications-button'));

    await waitFor(() => {
      expect(activeNativeSchedules.has('daily-1')).toBe(true);
    });
    expect(storage.save).toHaveBeenLastCalledWith(
      expect.objectContaining({
        enabled: true,
        scheduledDailyNotificationId: 'daily-1',
      })
    );

    await firstRender.unmount();

    // Session 2: App restarts with saved preferences -> cancels daily-1 and schedules daily-2
    const session2 = makeSessionAdapter();
    await render(<TestApp adapter={session2.adapter} storage={storage} />);

    await waitFor(() => {
      expect(session2.adapter.cancelScheduledNotification).toHaveBeenCalledWith('daily-1');
    });
    await waitFor(() => {
      expect(Array.from(activeNativeSchedules)).toEqual(['daily-2']);
    });

    // User disables reminders -> daily-2 is cancelled and 0 active schedules remain
    await fireEvent.press(screen.getByTestId('open-notification-settings-button'));
    await fireEvent.press(screen.getByTestId('toggle-notifications-button'));

    await waitFor(() => {
      expect(session2.adapter.cancelScheduledNotification).toHaveBeenCalledWith('daily-2');
    });
    expect(Array.from(activeNativeSchedules)).toEqual([]);
  });

  it('fails closed on SecureStore read error without overwriting storage and recovers on retry', async () => {
    const { adapter } = createMockAdapter();
    const load = jest
      .fn<Promise<ReminderPreferences | null>, []>()
      .mockRejectedValueOnce(
        new ReminderStorageError(
          'STORAGE_READ_FAILED',
          'Corrupt JSON',
          'Cài đặt nhắc nhở bị lỗi định dạng.'
        )
      )
      .mockResolvedValueOnce({
        enabled: true,
        eveningHour: 21,
        eveningMinute: 30,
        overspendingAlertsEnabled: true,
        hideAmountOnPush: true,
      });
    const save = jest.fn(async () => {});
    const storage: ReminderPreferencesStorage = { load, save };

    await render(<TestApp adapter={adapter} storage={storage} />);

    await waitFor(() => {
      expect(screen.getByTestId('notification-settings-summary')).toHaveTextContent(
        /Lỗi đọc cài đặt/
      );
    });

    await fireEvent.press(screen.getByTestId('open-notification-settings-button'));
    expect(screen.getByTestId('notification-settings-error')).toHaveTextContent(
      /Cài đặt nhắc nhở bị lỗi định dạng\./
    );
    expect(screen.getByTestId('retry-load-preferences-button')).toBeVisible();

    // Attempting to toggle while in fail-closed error state must not overwrite storage
    await fireEvent.press(screen.getByTestId('toggle-notifications-button'));
    expect(save).not.toHaveBeenCalled();

    // Retry reload recovers saved preferences cleanly
    await fireEvent.press(screen.getByTestId('retry-load-preferences-button'));
    await waitFor(() => {
      expect(screen.getByTestId('evening-time-value')).toHaveTextContent('21:30');
    });
    expect(screen.queryByTestId('notification-settings-error')).toBeNull();
  });

  it('routes notification taps using payload date and falls back to selectedDate for invalid dates', async () => {
    const { adapter, emitResponse } = createMockAdapter();

    await render(<TestApp adapter={adapter} />);

    // Add overspending on Day 9 (325k total -> 45k over) while viewing Day 10
    await fireEvent.press(screen.getByTestId('log-overspending-on-day-9'));

    await act(async () => {
      emitResponse({
        actionTarget: 'open_budget_recovery',
        alertId: 'overspending:2024-07-09:45000',
        date: '2024-07-09',
      });
    });

    expect(screen.getByTestId('budget-recovery-modal')).toBeVisible();
    expect(screen.getByTestId('recovery-overspent-amount')).toHaveTextContent('45.000 ₫');

    await fireEvent.press(screen.getByTestId('recovery-modal-close'));

    await act(async () => {
      emitResponse({
        actionTarget: 'open_budget_recovery',
        alertId: 'overspending:invalid',
        date: '2024-02-31',
      });
    });

    expect(screen.getByTestId('budget-recovery-modal')).toBeVisible();
    expect(screen.getByTestId('recovery-overspent-amount')).toHaveTextContent('10.000 ₫');
  });

  it('evaluates evening check-in explicitly in Asia/Ho_Chi_Minh regardless of host timezone', async () => {
    const { adapter } = createMockAdapter();
    // 13:05 UTC === 20:05 Asia/Ho_Chi_Minh
    const utcEveningInstant = () => new Date('2024-07-16T13:05:00Z');

    await render(<TestApp adapter={adapter} nowProvider={utcEveningInstant} />);
    await fireEvent.press(screen.getByTestId('select-empty-day-16'));

    expect(await screen.findByTestId('alert-banner-evening_checkin')).toBeVisible();
  });

  it('sets accessibilityViewIsModal and meets WCAG 2.1 AA contrast on alert & modal text', async () => {
    const hexToRgb = (hex: string): [number, number, number] => {
      const clean = hex.replace('#', '');
      return [
        parseInt(clean.slice(0, 2), 16),
        parseInt(clean.slice(2, 4), 16),
        parseInt(clean.slice(4, 6), 16),
      ];
    };
    const getLuminance = (r: number, g: number, b: number): number => {
      const [rs, gs, bs] = [r, g, b].map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * rs + 0.7152 * gs + 0.0722 * bs;
    };
    const contrast = (fg: string, bg: string): number => {
      const l1 = getLuminance(...hexToRgb(fg));
      const l2 = getLuminance(...hexToRgb(bg));
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };

    const { adapter } = createMockAdapter();
    const storage = createMemoryStorage();
    (storage.load as jest.Mock).mockRejectedValueOnce(
      new ReminderStorageError('STORAGE_READ_FAILED', 'fail', 'Lỗi bộ nhớ')
    );

    await render(<TestApp adapter={adapter} storage={storage} />);

    // Open BudgetRecoveryModal and verify accessibilityViewIsModal + sourceText contrast
    await fireEvent.press(await screen.findByTestId('alert-primary-action-overspending'));
    expect(screen.getByTestId('budget-recovery-modal')).toBeVisible();
    expect(screen.getByTestId('budget-recovery-overlay').props.accessibilityViewIsModal).toBe(true);

    const sourceStyle = StyleSheet.flatten(screen.getByTestId('recovery-source-label').props.style);
    expect(contrast(sourceStyle.color, colors.surfaceSubtle)).toBeGreaterThanOrEqual(4.5);

    await fireEvent.press(screen.getByTestId('recovery-modal-close'));

    // Open NotificationSettingsModal and verify accessibilityViewIsModal + errorBanner contrast
    await fireEvent.press(screen.getByTestId('open-notification-settings-button'));
    expect(screen.getByTestId('notification-settings-modal')).toBeVisible();
    expect(
      screen.getByTestId('notification-settings-overlay').props.accessibilityViewIsModal
    ).toBe(true);

    const errorBannerText = screen.getByText('Lỗi bộ nhớ');
    const errorTextStyle = StyleSheet.flatten(errorBannerText.props.style);
    expect(contrast(errorTextStyle.color, colors.dangerLight)).toBeGreaterThanOrEqual(4.5);
  });

  const parseHexRgb = (hex: string): [number, number, number] => {
    const clean = hex.replace('#', '');
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  };

  const resolveColorOver = (color: string, backgroundHex: string): [number, number, number] => {
    if (color.startsWith('#')) {
      return parseHexRgb(color);
    }
    const match = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
    if (!match) {
      throw new Error(`Unsupported color format in contrast check: ${color}`);
    }
    const r = Number(match[1]);
    const g = Number(match[2]);
    const b = Number(match[3]);
    const alpha = match[4] !== undefined ? Number(match[4]) : 1;
    const [bgR, bgG, bgB] = parseHexRgb(backgroundHex);
    return [
      Math.round(r * alpha + bgR * (1 - alpha)),
      Math.round(g * alpha + bgG * (1 - alpha)),
      Math.round(b * alpha + bgB * (1 - alpha)),
    ];
  };

  const getRelativeLuminance = ([r, g, b]: [number, number, number]): number => {
    const linearize = (channel: number) => {
      const srgb = channel / 255;
      return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
  };

  const getContrastRatio = (fg: string, bg: string, containerHex = bg): number => {
    const resolvedBg = resolveColorOver(bg, containerHex);
    const bgAsHex = `#${resolvedBg.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
    const fgLum = getRelativeLuminance(resolveColorOver(fg, bgAsHex));
    const bgLum = getRelativeLuminance(resolvedBg);
    return (Math.max(fgLum, bgLum) + 0.05) / (Math.min(fgLum, bgLum) + 0.05);
  };

  it('adapts danger overspending banner and smart reminder settings bar to dark mode and runtime toggle', async () => {
    const darkColors = getComponentColors(darkPalette);
    const { adapter } = createMockAdapter();

    await render(<TestApp adapter={adapter} initialThemeMode="dark" showThemeToggle />);

    const banner = await screen.findByTestId('alert-banner-overspending');
    const settingsBar = screen.getByTestId('open-notification-settings-button');
    const badge = screen.getByTestId('alert-badge-overspending');
    const primaryAction = screen.getByTestId('alert-primary-action-overspending');
    const dismissButton = screen.getByTestId('alert-dismiss-overspending');

    expect(StyleSheet.flatten(settingsBar.props.style)).toMatchObject({
      backgroundColor: darkColors.surface,
      borderColor: darkColors.border,
    });
    const settingsTitleStyle = StyleSheet.flatten(screen.getByText('Nhắc nhở thông minh').props.style);
    const settingsSummaryStyle = StyleSheet.flatten(
      screen.getByTestId('notification-settings-summary').props.style
    );
    expect(settingsTitleStyle.color).toBe(darkColors.text);
    expect(settingsSummaryStyle.color).toBe(darkColors.muted);
    expect(StyleSheet.flatten(screen.getByText('›').props.style).color).toBe(darkColors.muted);

    expect(StyleSheet.flatten(banner.props.style)).toMatchObject({
      backgroundColor: darkColors.dangerLight,
      borderColor: darkColors.dangerSoft,
    });
    expect(StyleSheet.flatten(badge.props.style).backgroundColor).toBe(darkColors.dangerSoft);
    expect(StyleSheet.flatten(primaryAction.props.style).backgroundColor).toBe(
      darkColors.dangerText
    );
    expect(StyleSheet.flatten(dismissButton.props.style)).toMatchObject({
      backgroundColor: darkColors.surface,
      borderColor: darkColors.border,
    });

    const dangerTitleStyle = StyleSheet.flatten(screen.getByText(OVERSPENDING_ALERT_TITLE).props.style);
    const dangerMsgStyle = StyleSheet.flatten(
      screen.getByTestId('alert-message-overspending').props.style
    );
    const primaryActionTextStyle = StyleSheet.flatten(
      screen.getByText('Xem kế hoạch điều chỉnh').props.style
    );
    const dismissTextStyle = StyleSheet.flatten(screen.getByText('Bỏ qua').props.style);

    expect(
      getContrastRatio(dangerTitleStyle.color, darkColors.dangerLight, darkPalette.background)
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      getContrastRatio(dangerMsgStyle.color, darkColors.dangerLight, darkPalette.background)
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      getContrastRatio(primaryActionTextStyle.color, darkColors.dangerText)
    ).toBeGreaterThanOrEqual(4.5);
    expect(getContrastRatio(dismissTextStyle.color, darkColors.surface)).toBeGreaterThanOrEqual(
      4.5
    );
    expect(getContrastRatio(settingsTitleStyle.color, darkColors.surface)).toBeGreaterThanOrEqual(
      4.5
    );
    expect(
      getContrastRatio(settingsSummaryStyle.color, darkColors.surface)
    ).toBeGreaterThanOrEqual(4.5);

    // Toggle to light mode at runtime without remounting
    await fireEvent.press(screen.getByTestId('theme-toggle-button'));

    expect(StyleSheet.flatten(screen.getByTestId('open-notification-settings-button').props.style)).toMatchObject({
      backgroundColor: colors.surface,
      borderColor: colors.border,
    });
    expect(StyleSheet.flatten(screen.getByTestId('alert-banner-overspending').props.style)).toMatchObject({
      backgroundColor: colors.dangerLight,
      borderColor: colors.dangerSoft,
    });
    expect(StyleSheet.flatten(screen.getByTestId('alert-badge-overspending').props.style).backgroundColor).toBe(
      colors.dangerSoft
    );
    expect(StyleSheet.flatten(screen.getByTestId('alert-primary-action-overspending').props.style).backgroundColor).toBe(
      colors.dangerText
    );
    expect(StyleSheet.flatten(screen.getByTestId('alert-dismiss-overspending').props.style)).toMatchObject({
      backgroundColor: colors.surface,
      borderColor: colors.border,
    });
  });

  it('adapts warning evening check-in banner to dark mode and runtime toggle with AA contrast', async () => {
    const darkColors = getComponentColors(darkPalette);
    const { adapter } = createMockAdapter();

    await render(<TestApp adapter={adapter} initialThemeMode="dark" showThemeToggle />);
    await fireEvent.press(screen.getByTestId('select-empty-day-16'));

    const warningBanner = await screen.findByTestId('alert-banner-evening_checkin');
    const badge = screen.getByTestId('alert-badge-evening_checkin');
    const primaryAction = screen.getByTestId('alert-primary-action-evening_checkin');
    const dismissButton = screen.getByTestId('alert-dismiss-evening_checkin');

    expect(StyleSheet.flatten(warningBanner.props.style)).toMatchObject({
      backgroundColor: darkColors.warningLight,
      borderColor: darkColors.warningBorder,
    });
    expect(StyleSheet.flatten(badge.props.style).backgroundColor).toBe(darkColors.warningSoft);
    expect(StyleSheet.flatten(primaryAction.props.style).backgroundColor).toBe(
      darkColors.warningText
    );
    expect(StyleSheet.flatten(dismissButton.props.style).backgroundColor).toBe(darkColors.surface);

    const warningTitleStyle = StyleSheet.flatten(
      screen.getByText(EVENING_CHECKIN_TITLE).props.style
    );
    const warningMsgStyle = StyleSheet.flatten(
      screen.getByTestId('alert-message-evening_checkin').props.style
    );
    const primaryTextStyle = StyleSheet.flatten(screen.getByText('Ghi chi tiêu ngay').props.style);
    const dismissTextStyle = StyleSheet.flatten(screen.getByText('Bỏ qua').props.style);

    expect(warningTitleStyle.color).toBe(darkColors.warningText);
    expect(warningMsgStyle.color).toBe(darkColors.text);
    expect(
      getContrastRatio(warningTitleStyle.color, darkColors.warningLight, darkPalette.background)
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      getContrastRatio(warningMsgStyle.color, darkColors.warningLight, darkPalette.background)
    ).toBeGreaterThanOrEqual(4.5);
    expect(getContrastRatio(primaryTextStyle.color, darkColors.warningText)).toBeGreaterThanOrEqual(
      4.5
    );
    expect(getContrastRatio(dismissTextStyle.color, darkColors.surface)).toBeGreaterThanOrEqual(
      4.5
    );

    // Toggle to light mode at runtime without remounting
    await fireEvent.press(screen.getByTestId('theme-toggle-button'));

    expect(StyleSheet.flatten(screen.getByTestId('alert-banner-evening_checkin').props.style)).toMatchObject({
      backgroundColor: colors.warningLight,
      borderColor: colors.warningBorder,
    });
    expect(StyleSheet.flatten(screen.getByTestId('alert-badge-evening_checkin').props.style).backgroundColor).toBe(
      colors.warningSoft
    );
    expect(StyleSheet.flatten(screen.getByTestId('alert-primary-action-evening_checkin').props.style).backgroundColor).toBe(
      colors.warningText
    );
  });
});
