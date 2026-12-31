import { act, fireEvent, render, screen } from '@testing-library/react-native';
import * as Notifications from 'expo-notifications';
import { Alert } from 'react-native';
import * as AppUsageModule from '../modules/app-usage/src';
import * as CaptureModule from '../modules/notification-capture/src';
import type { SpendingCoachRequest, SpendingCoachResponse } from '../src/api/contracts';
import { CoachProvider } from '../src/coach/CoachContext';
import { momentAt } from '../src/coach/engine';
import { type CoachDocument, EMPTY_COACH } from '../src/coach/types';
import { CoachScreen } from '../src/components/coach/CoachScreen';
import type { Transaction } from '../src/types/transaction';

const TODAY = '2026-12-22';
const mockJudge = jest.fn<Promise<SpendingCoachResponse>, [SpendingCoachRequest]>();
let mockLedger: Record<string, unknown>;
let mockWarnings = false;
let mockOverspending = true;
const mockToggleOverspending = jest.fn(async (enabled: boolean) => { mockOverspending = enabled; });
jest.mock('../src/auth/AuthContext', () => ({
  useAuth: () => mockAuth,
}));
const mockAuth = { apiClient: { judgeSpending: (request: SpendingCoachRequest) => mockJudge(request) }, isApiConfigured: true };
jest.mock('../src/context/LedgerContext', () => ({ useLedger: () => mockLedger }));
jest.mock('../src/planner/PlannerContext', () => ({ usePlanner: () => ({ today: '2026-12-22' }) }));
jest.mock('../src/context/NotificationContext', () => ({
  useOptionalNotifications: () => ({
    preferences: { enabled: mockWarnings, overspendingAlertsEnabled: mockOverspending }, preferencesLoadStatus: 'loaded',
    toggleOverspendingAlerts: (enabled: boolean) => mockToggleOverspending(enabled),
  }),
}));
jest.mock('../modules/app-usage/src', () => ({
  isAppUsageAvailable: jest.fn(() => true), isAppUsageGranted: jest.fn(async () => true),
  openAppUsageSettings: jest.fn(async () => true), getAppUsage: jest.fn(async () => []),
}));
jest.mock('../modules/notification-capture/src', () => ({ setLargeAmountThreshold: jest.fn(async () => true) }));
jest.mock('expo-notifications', () => ({
  getAllScheduledNotificationsAsync: jest.fn(async () => mockScheduled.map((identifier) => ({ identifier }))),
  cancelScheduledNotificationAsync: jest.fn(async () => {}),
  scheduleNotificationAsync: jest.fn(async () => 'id'),
  setNotificationHandler: jest.fn(),
  setNotificationChannelAsync: jest.fn(async () => {}),
  getPermissionsAsync: jest.fn(async () => ({ granted: mockAllowed, status: mockAllowed ? 'granted' : 'denied', canAskAgain: false })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: mockAllowed, status: mockAllowed ? 'granted' : 'denied', canAskAgain: false })),
  SchedulableTriggerInputTypes: { DATE: 'date', DAILY: 'daily' },
  AndroidImportance: { HIGH: 4, DEFAULT: 3 }, AndroidNotificationVisibility: { PRIVATE: 0 },
}));
let mockScheduled: string[] = [];
let mockAllowed = true;

const lunch: Transaction = {
  id: 'l', amount: 40_000, categoryId: 'food', note: 'Cơm', date: TODAY, time: '12:00', createdAt: momentAt(TODAY, '12:00').toISOString(),
};
const on = (extra: Partial<CoachDocument> = {}, usage = false): CoachDocument => ({
  ...EMPTY_COACH, settings: { enabled: true, kinds: { ...EMPTY_COACH.settings.kinds, app_usage: usage } }, ...extra,
});
const answer = (extra: Partial<SpendingCoachResponse> = {}): SpendingCoachResponse => ({
  kind: 'day_review', decision: 'notify', title: 'AI viết', body: 'Nội dung', topic: null, ...extra,
});

let saved: unknown;
let now: Date;
const store = { read: async () => saved, write: async (_name: string, value: unknown) => { saved = value; } };
const doc = () => saved as CoachDocument;
const App = () => <CoachProvider scope="u" store={store} nowProvider={() => now}><CoachScreen onBack={() => {}} /></CoachProvider>;
const settle = () => act(async () => { await jest.advanceTimersByTimeAsync(4_000); });
async function open() {
  const view = await render(<App />);
  await settle();
  return view;
}
const presented = () => jest.mocked(Notifications.scheduleNotificationAsync).mock.calls.map(([request]) => request)
  .filter(({ trigger }) => !(trigger && 'date' in trigger));
const planned = () => jest.mocked(Notifications.scheduleNotificationAsync).mock.calls.map(([request]) => request)
  .filter(({ trigger }) => trigger && 'date' in trigger);

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  saved = null;
  now = momentAt(TODAY, '10:00');
  mockScheduled = [];
  mockAllowed = true;
  mockWarnings = false;
  mockOverspending = true;
  mockLedger = { historyTransactions: [], isHydratingBudget: false, isBudgetAvailable: true, dailyBudgetLimit: 100_000 };
  mockJudge.mockResolvedValue(answer({ decision: 'unavailable', title: null, body: null }));
});
afterEach(() => jest.restoreAllMocks());

it('sends nothing until the student agrees that spending goes to Gemini', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  mockLedger = { ...mockLedger, historyTransactions: [{ ...lunch, amount: 500_000 }] };
  await open();
  expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  expect(mockJudge).not.toHaveBeenCalled();
  expect(screen.getByTestId('coach-test-meal')).toBeDisabled();

  await fireEvent(screen.getByTestId('coach-enabled'), 'valueChange', true);
  expect(alert.mock.calls[0][1]).toContain('Gemini');
  expect(saved).toBeNull();
  await act(async () => alert.mock.calls[0][2]?.[1].onPress?.());
  await settle();
  expect(doc().settings.enabled).toBe(true);
  expect(planned().length).toBeGreaterThan(0);
});

it('stays off and says why when the phone blocks notifications', async () => {
  mockAllowed = false;
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await open();
  await fireEvent(screen.getByTestId('coach-enabled'), 'valueChange', true);
  await act(async () => alert.mock.calls[0][2]?.[1].onPress?.());
  await settle();
  expect(screen.getByTestId('coach-error')).toHaveTextContent(/đang chặn thông báo/);
  expect(saved).toBeNull();
});

it('keeps the fixed reminders when AI does not answer, and cancels ones no longer needed', async () => {
  saved = on();
  mockScheduled = ['carenta-coach-review-2026-12-01', 'carenta-planner-x'];
  mockLedger = { ...mockLedger, historyTransactions: [lunch] };
  mockJudge.mockRejectedValue(new Error('offline'));
  await open();
  expect(planned().some(({ identifier }) => identifier === 'carenta-coach-review-2026-12-23')).toBe(true);
  const cancelled = jest.mocked(Notifications.cancelScheduledNotificationAsync).mock.calls.map(([id]) => id);
  expect(new Set(cancelled)).toEqual(new Set(['carenta-coach-review-2026-12-01']));
});

it('uses the text of AI for 21:00 and asks again only when the expenses change', async () => {
  saved = on();
  mockLedger = { ...mockLedger, historyTransactions: [lunch] };
  mockJudge.mockResolvedValue(answer({ title: 'Hình như thiếu bữa tối' }));
  const view = await open();
  expect(doc().entries.find(({ id }) => id === `review-${TODAY}`)).toMatchObject({ title: 'Hình như thiếu bữa tối', writtenBy: 'ai' });
  expect(mockJudge).toHaveBeenCalledTimes(1);
  expect(mockJudge.mock.calls[0][0]).toMatchObject({ kind: 'day_review', today: TODAY, daily_limit: 100_000 });

  mockLedger = { ...mockLedger, historyTransactions: [lunch, { ...lunch, id: 'd', time: '09:00', note: 'Phở' }] };
  mockJudge.mockResolvedValue(answer({ decision: 'skip', title: null, body: null }));
  await view.rerender(<App />);
  await settle();
  expect(mockJudge).toHaveBeenCalledTimes(2);
  expect(doc().entries.some(({ id }) => id === `review-${TODAY}`)).toBe(false);
});

it('warns once a day about the budget, and leaves it to the existing warning when that is on', async () => {
  saved = on();
  mockLedger = { ...mockLedger, historyTransactions: [{ ...lunch, amount: 150_000 }] };
  mockWarnings = true;
  const first = await open();
  expect(presented()).toHaveLength(0);
  await first.unmount();

  mockWarnings = false;
  const second = await open();
  expect(presented()).toHaveLength(1);
  await second.unmount();
  await open();
  expect(presented()).toHaveLength(1);
});

it('has one switch for the budget warning, which also works while the manager is off', async () => {
  mockWarnings = true;
  const first = await open();
  expect(screen.getByTestId('coach-kind-meal').props.disabled).toBe(true);
  expect(screen.getByTestId('coach-kind-over_budget').props.disabled).toBe(false);
  await fireEvent(screen.getByTestId('coach-kind-over_budget'), 'valueChange', false);
  expect(mockToggleOverspending).toHaveBeenCalledWith(false);
  await first.unmount();

  // Off means off: the manager does not step in for the warning that was switched off.
  saved = on();
  mockLedger = { ...mockLedger, historyTransactions: [{ ...lunch, amount: 150_000 }] };
  await open();
  expect(screen.getByTestId('coach-kind-over_budget').props.value).toBe(false);
  expect(presented()).toHaveLength(0);
});

it('says on the main switch that spending goes to Gemini', async () => {
  await open();
  expect(screen.getByText(/dữ liệu chi tiêu được gửi đến Gemini/)).toBeTruthy();
});

it('gives an old digest its title when the app is opened after the period ended', async () => {
  saved = on({
    entries: [{ id: 'digest-week-2026-12-20', kind: 'digest', title: 'Thống kê tuần đã sẵn sàng', body: 'b', at: momentAt('2026-12-20', '20:30').toISOString(), route: '/reports', writtenBy: 'rules' }],
  });
  mockJudge.mockResolvedValue(answer({ kind: 'digest', title: 'Tuần này đúng ngân sách' }));
  await open();
  expect(mockJudge.mock.calls[0][0]).toMatchObject({ kind: 'digest', period: 'week', today: '2026-12-20' });
  expect(doc().entries.find(({ id }) => id === 'digest-week-2026-12-20')?.title).toBe('Tuần này đúng ngân sách');
});

it('plans one app-usage reminder for the evening and passes the recent topics to AI', async () => {
  const usage = [{ group: 'game' as const, minutes: 900, night_minutes: 0 }];
  jest.mocked(AppUsageModule.getAppUsage).mockResolvedValue(usage);
  saved = on({ usageSent: { shopping_spree: momentAt('2026-12-20', '19:30').toISOString() } }, true);
  mockJudge.mockResolvedValue(answer({ kind: 'app_usage', title: 'Chơi game hơi nhiều', topic: 'game_spending' }));
  await open();
  expect(mockJudge.mock.calls[0][0]).toMatchObject({ kind: 'app_usage', usage, excluded_topics: ['shopping_spree'] });
  expect(doc().entries.find(({ kind }) => kind === 'app_usage')).toMatchObject({ title: 'Chơi game hơi nhiều', at: momentAt(TODAY, '19:30').toISOString() });
  expect(doc().usageSent.game_spending).toBe(momentAt(TODAY, '19:30').toISOString());
  await fireEvent(screen.getByTestId('coach-kind-digest'), 'valueChange', false);
  await settle();
  expect(mockJudge).toHaveBeenCalledTimes(1);
});

it('gives Notification Capture the amount that is large, and clears everything on sign-out', async () => {
  saved = on();
  mockLedger = { ...mockLedger, historyTransactions: [1, 2, 3, 4, 5].map((n) => ({ ...lunch, id: `${n}`, date: `2026-12-1${n}`, amount: 50_000 })) };
  const view = await open();
  expect(CaptureModule.setLargeAmountThreshold).toHaveBeenLastCalledWith(150_000);
  mockScheduled = ['carenta-coach-a', 'carenta-daily'];
  jest.mocked(Notifications.cancelScheduledNotificationAsync).mockClear();
  await view.unmount();
  await settle();
  expect(jest.mocked(Notifications.cancelScheduledNotificationAsync).mock.calls).toEqual([['carenta-coach-a']]);
  expect(CaptureModule.setLargeAmountThreshold).toHaveBeenLastCalledWith(null);
});

describe('test buttons', () => {
  const press = async (test: string) => {
    await fireEvent.press(screen.getByTestId(`coach-test-${test}`));
    await settle();
    return screen.getByTestId(`coach-test-result-${test}`);
  };

  it.each(['large_transaction', 'over_budget', 'meal', 'day_review', 'digest_week', 'digest_month', 'digest_year', 'app_usage'])(
    'shows a notification for %s even without AI', async (test) => {
      saved = on();
      await open();
      expect(await press(test)).toHaveTextContent(/Câu mẫu/);
      expect(presented()).toHaveLength(1);
      expect(presented()[0].content.title).toMatch(/^\[Thử\] /);
    }
  );

  it('says when AI wrote the text', async () => {
    saved = on();
    await open();
    mockJudge.mockResolvedValue(answer({ kind: 'digest', title: 'Tháng này chơi game quá đà' }));
    expect(await press('digest_month')).toHaveTextContent(/Tháng này chơi game quá đà.*AI viết/);
    expect(mockJudge.mock.calls.at(-1)?.[0]).toMatchObject({ kind: 'digest', period: 'month', preview: true });
  });

  it('schedules one that arrives after a minute and survives the next plan', async () => {
    saved = on();
    await open();
    await press('scheduled');
    expect(planned().find(({ identifier }) => identifier === 'carenta-coach-test-scheduled')?.trigger).toMatchObject({ date: new Date(now.getTime() + 60_000) });
    await fireEvent(screen.getByTestId('coach-kind-meal'), 'valueChange', false);
    await settle();
    expect(doc().entries.some(({ id }) => id === 'test-scheduled')).toBe(true);
  });
});

describe('meal windows', () => {
  it('saves a changed time as the student\'s own and can go back to learning', async () => {
    saved = on({ mealWindows: EMPTY_COACH.mealWindows.map((window) => ({ ...window, enabled: true })) });
    await open();
    await fireEvent.press(screen.getByTestId('meal-lunch-end-later'));
    await settle();
    expect(doc().mealWindows[1]).toMatchObject({ start: '11:00', end: '13:15', source: 'user' });
    await fireEvent.press(screen.getByTestId('meal-lunch-reset'));
    await settle();
    expect(doc().mealWindows[1]).toEqual(EMPTY_COACH.mealWindows[1]);
  });

  it('counts every quick tap and never saves an end before the start', async () => {
    saved = on({ mealWindows: EMPTY_COACH.mealWindows.map((window) => ({ ...window, start: '11:00', end: '11:45', enabled: true })) });
    await open();
    const earlier = screen.getByTestId('meal-lunch-end-earlier');
    await act(async () => { for (let tap = 0; tap < 4; tap += 1) earlier.props.onClick?.({ nativeEvent: {}, stopPropagation() {}, persist() {} }); });
    await settle();
    expect(doc().mealWindows[1]).toMatchObject({ start: '11:00', end: '11:15' });
    expect(screen.getByText(/ít nhất 15 phút/)).toBeTruthy();
  });

  it('refuses an end before the start', async () => {
    saved = on({ mealWindows: EMPTY_COACH.mealWindows.map((window) => ({ ...window, start: '11:00', end: '11:15', enabled: true })) });
    await open();
    await fireEvent.press(screen.getByTestId('meal-lunch-end-earlier'));
    await settle();
    expect(screen.getByText(/ít nhất 15 phút/)).toBeTruthy();
    expect(doc().mealWindows[1].source).toBe('default');
  });
});

it('keeps unreadable settings and offers a retry', async () => {
  saved = { version: 9 };
  await open();
  expect(screen.getByTestId('coach-retry')).toBeTruthy();
  expect(saved).toEqual({ version: 9 });
});
