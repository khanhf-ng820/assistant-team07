import {
  createExpoNotificationAdapter,
  createSecureReminderPreferencesStorage,
  DAILY_CHECKIN_NOTIFICATION_ID,
  normalizeNotificationPermission,
  ReminderStorageError,
} from '../src/notifications/localNotifications';

const mockGetItemAsync = jest.fn();
const mockSetItemAsync = jest.fn();
const mockGetPermissionsAsync = jest.fn();
const mockScheduleNotificationAsync = jest.fn();
const mockGetAllScheduledNotificationsAsync = jest.fn();
const mockAddNotificationResponseReceivedListener = jest.fn();

jest.mock('expo-secure-store', () => ({
  getItemAsync: (...args: unknown[]) => mockGetItemAsync(...args),
  setItemAsync: (...args: unknown[]) => mockSetItemAsync(...args),
}));

jest.mock('expo-notifications', () => ({
  getPermissionsAsync: (...args: unknown[]) => mockGetPermissionsAsync(...args),
  scheduleNotificationAsync: (...args: unknown[]) => mockScheduleNotificationAsync(...args),
  getAllScheduledNotificationsAsync: (...args: unknown[]) =>
    mockGetAllScheduledNotificationsAsync(...args),
  addNotificationResponseReceivedListener: (...args: unknown[]) =>
    mockAddNotificationResponseReceivedListener(...args),
  setNotificationHandler: jest.fn(),
  SchedulableTriggerInputTypes: { DAILY: 'daily' },
}));

describe('localNotifications permission & storage boundaries', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('normalizes granted, denied, blocked, and unavailable permission responses', () => {
    expect(normalizeNotificationPermission({ status: 'granted', granted: true })).toEqual({
      outcome: 'granted',
      canAskAgain: true,
    });
    expect(
      normalizeNotificationPermission({ status: 'denied', granted: false, canAskAgain: true })
    ).toEqual({
      outcome: 'denied',
      canAskAgain: true,
    });
    expect(
      normalizeNotificationPermission({ status: 'denied', granted: false, canAskAgain: false })
    ).toEqual({
      outcome: 'blocked',
      canAskAgain: false,
    });
    expect(normalizeNotificationPermission(null)).toEqual({
      outcome: 'unavailable',
      canAskAgain: false,
    });
  });

  it('degrades gracefully when expo-notifications native module is missing or throws', async () => {
    const missingAdapter = createExpoNotificationAdapter(async () => null);
    await expect(missingAdapter.getPermissions()).resolves.toEqual({
      outcome: 'unavailable',
      canAskAgain: false,
    });

    mockGetPermissionsAsync.mockRejectedValueOnce(new Error('Native module missing'));
    mockScheduleNotificationAsync.mockRejectedValueOnce(new Error('Native module missing'));

    const adapter = createExpoNotificationAdapter(async () => ({
      getPermissionsAsync: mockGetPermissionsAsync,
      scheduleNotificationAsync: mockScheduleNotificationAsync,
      setNotificationHandler: jest.fn(),
    }));
    await expect(adapter.getPermissions()).resolves.toEqual({
      outcome: 'unavailable',
      canAskAgain: false,
    });
    await expect(
      adapter.presentLocalNotification({
        title: 'Test',
        body: 'Body',
        data: {
          alertId: 'a1',
          kind: 'overspending',
          actionTarget: 'open_budget_recovery',
        },
      })
    ).resolves.toBeNull();
  });

  it('fails closed on corrupt reminder preferences storage and saves valid values', async () => {
    const storage = createSecureReminderPreferencesStorage('test.prefs');

    mockGetItemAsync.mockResolvedValueOnce(null);
    await expect(storage.load()).resolves.toBeNull();

    mockGetItemAsync.mockResolvedValueOnce('{not-valid-json');
    await expect(storage.load()).rejects.toThrow(ReminderStorageError);

    mockGetItemAsync.mockResolvedValueOnce(JSON.stringify({ enabled: 'yes' }));
    await expect(storage.load()).rejects.toMatchObject({ code: 'STORAGE_READ_FAILED' });

    mockGetItemAsync.mockResolvedValueOnce(
      JSON.stringify({
        enabled: true,
        eveningHour: 20,
        eveningMinute: 0,
        overspendingAlertsEnabled: true,
        hideAmountOnPush: 'bad',
      })
    );
    await expect(storage.load()).rejects.toMatchObject({ code: 'STORAGE_READ_FAILED' });

    // Backwards-compatible load when hideAmountOnPush was omitted in older payloads
    mockGetItemAsync.mockResolvedValueOnce(
      JSON.stringify({
        enabled: true,
        eveningHour: 20,
        eveningMinute: 30,
        overspendingAlertsEnabled: true,
      })
    );
    await expect(storage.load()).resolves.toEqual({
      enabled: true,
      eveningHour: 20,
      eveningMinute: 30,
      overspendingAlertsEnabled: true,
      hideAmountOnPush: false,
      scheduledDailyNotificationId: null,
    });

    mockSetItemAsync.mockRejectedValueOnce(new Error('Keychain locked'));
    await expect(
      storage.save({
        enabled: true,
        eveningHour: 20,
        eveningMinute: 30,
        overspendingAlertsEnabled: true,
        hideAmountOnPush: false,
      })
    ).rejects.toMatchObject({ code: 'STORAGE_WRITE_FAILED' });

    mockSetItemAsync.mockResolvedValueOnce(undefined);
    await storage.save({
      enabled: true,
      eveningHour: 21,
      eveningMinute: 15,
      overspendingAlertsEnabled: false,
      hideAmountOnPush: true,
      scheduledDailyNotificationId: 'daily-1',
    });
    expect(mockSetItemAsync).toHaveBeenLastCalledWith(
      'test.prefs',
      JSON.stringify({
        enabled: true,
        eveningHour: 21,
        eveningMinute: 15,
        overspendingAlertsEnabled: false,
        hideAmountOnPush: true,
        scheduledDailyNotificationId: 'daily-1',
      })
    );
  });

  it('uses stable identifier when scheduling daily reminder and forwards validated payload date on tap', async () => {
    mockScheduleNotificationAsync.mockResolvedValueOnce(DAILY_CHECKIN_NOTIFICATION_ID);
    mockGetAllScheduledNotificationsAsync.mockResolvedValueOnce([
      {
        identifier: DAILY_CHECKIN_NOTIFICATION_ID,
        content: { data: { kind: 'scheduled_daily_checkin' } },
      },
      {
        identifier: 'other-notif',
        content: { data: { kind: 'overspending' } },
      },
    ]);
    let capturedResponseListener: ((response: unknown) => void) | null = null;
    mockAddNotificationResponseReceivedListener.mockImplementationOnce(
      (cb: (response: unknown) => void) => {
        capturedResponseListener = cb;
        return { remove: jest.fn() };
      }
    );

    const adapter = createExpoNotificationAdapter(async () => ({
      scheduleNotificationAsync: mockScheduleNotificationAsync,
      getAllScheduledNotificationsAsync: mockGetAllScheduledNotificationsAsync,
      addNotificationResponseReceivedListener: mockAddNotificationResponseReceivedListener,
      setNotificationHandler: jest.fn(),
      SchedulableTriggerInputTypes: {
        DAILY: 'daily',
      } as unknown as typeof import('expo-notifications').SchedulableTriggerInputTypes,
    }));

    const scheduledId = await adapter.scheduleDailyCheckInReminder(20, 30);
    expect(scheduledId).toBe(DAILY_CHECKIN_NOTIFICATION_ID);
    expect(mockScheduleNotificationAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        identifier: DAILY_CHECKIN_NOTIFICATION_ID,
      })
    );

    const existingIds = await adapter.getScheduledDailyNotificationIds?.();
    expect(existingIds).toEqual([DAILY_CHECKIN_NOTIFICATION_ID]);

    const received: unknown[] = [];
    const unsubscribe = adapter.subscribeNotificationResponse((event) => {
      received.push(event);
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(capturedResponseListener).not.toBeNull();
    const invokeResponse = capturedResponseListener as unknown as (response: unknown) => void;

    invokeResponse({
      notification: {
        request: {
          content: {
            data: {
              actionTarget: 'open_budget_recovery',
              alertId: 'overspending:2024-07-09:45000',
              date: '2024-07-09',
            },
          },
        },
      },
    });
    invokeResponse({
      notification: {
        request: {
          content: {
            data: {
              actionTarget: 'open_budget_recovery',
              alertId: 'bad-date',
              date: '2024-02-31',
            },
          },
        },
      },
    });

    expect(received).toEqual([
      {
        actionTarget: 'open_budget_recovery',
        alertId: 'overspending:2024-07-09:45000',
        date: '2024-07-09',
      },
      {
        actionTarget: 'open_budget_recovery',
        alertId: 'bad-date',
        date: undefined,
      },
    ]);

    unsubscribe();
  });
});
