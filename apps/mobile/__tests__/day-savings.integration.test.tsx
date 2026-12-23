import { fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import SavingsScreen from '../app/(tabs)/savings';
import MenuScreen from '../app/(tabs)/index';
import StatsScreen from '../app/(tabs)/stats';
import TabsLayout from '../app/(tabs)/_layout';
import RootLayout from '../app/_layout';
import AiChatRoute from '../app/ai-chat';
import PlansRoute from '../app/plans';
import ProfileRoute from '../app/profile';
import type { LocalLedgerSnapshot } from '../src/context/LedgerContext';
import { newFixedItem, SALARY_ID } from '../src/planner/fixedItems';
import { EMPTY_PLANNER_DATA, type PlannerData } from '../src/planner/types';
import { DEFAULT_STUDENT_PROFILE } from '../src/profile/studentProfile';
import type { DayCloseState } from '../src/savings/dayClose';
import * as goalModule from '../src/savings/goal';
import type { SessionDocument } from '../src/session/documents';
import type { Transaction } from '../src/types/transaction';

const mockDocuments = new Map<string, unknown>();
let mockFailSession = false;
jest.mock('../src/storage/jsonStore', () => ({
  deviceJsonStore: {
    read: async (name: string) => mockDocuments.get(name) ?? null,
    write: async (name: string, value: unknown) => {
      if (mockFailSession && name.startsWith('session')) throw new Error('disk full');
      mockDocuments.set(name, value);
    },
  },
}));

const TODAY = '2026-12-22'; // Ten days left in the month, today included.
const YESTERDAY = '2026-12-21';
const spent = (id: string, amount: number, date = YESTERDAY): Transaction => ({
  id, note: 'Cơm', amount, date, categoryId: 'food', time: '09:00', createdAt: `${date}T02:00:00.000Z`,
});
const START: DayCloseState = { autoSave: true, closedThrough: '2026-12-20', limits: {}, unseen: [], pending: [] };

/** Yesterday: 1,500,000 free over eleven days is 136,363 to spend; 1,500,000 to save in 31 days is 48,388. */
function signIn(options: { transactions?: Transaction[]; dayClose?: DayCloseState; planner?: Partial<PlannerData>; session?: Partial<SessionDocument> } = {}) {
  mockDocuments.set('session-local', {
    version: 1, profile: DEFAULT_STUDENT_PROFILE, signedIn: true, dailySpendTargetVnd: null, dayClose: options.dayClose ?? START, ...options.session,
  });
  mockDocuments.set('ledger-local', {
    version: 1, transactions: options.transactions ?? [], balanceBeforeRecordedExpenses: 2_000_000,
    activeGoal: {
      id: 'g1', title: 'Mua laptop', target_amount: 2_000_000, deadline: '2027-01-21', allocated_amount: 500_000,
      remaining_target: 1_500_000, saving_days: 30, suggested_daily_saving: 50_000, status: 'on_track', is_completed: false,
      created_at: '2026-12-01T00:00:00.000Z',
    },
    unpaidCommitments: 0, savingsReserved: 0, onboardingProfile: null,
  });
  mockDocuments.set('planner-local', { ...EMPTY_PLANNER_DATA, lastAnalyzedAt: `${TODAY}T01:00:00.000Z`, ...options.planner });
}
const ledger = () => mockDocuments.get('ledger-local') as LocalLedgerSnapshot;
const session = () => mockDocuments.get('session-local') as SessionDocument;
const planner = () => mockDocuments.get('planner-local') as PlannerData;
const deposits = () => (ledger().savingsMovements ?? []).map(({ id, date, amount }) => `${id} ${date} ${amount}`);

const routes = {
  _layout: RootLayout, '(tabs)/_layout': TabsLayout, '(tabs)/index': MenuScreen, '(tabs)/savings': SavingsScreen, '(tabs)/stats': StatsScreen,
  'ai-chat': AiChatRoute, plans: PlansRoute, profile: ProfileRoute,
};
const open = (initialUrl: string) => renderRouter(routes, { initialUrl });
async function say(text: string) {
  await fireEvent.changeText(await screen.findByTestId('ai-chat-input'), text);
  await fireEvent.press(screen.getByTestId('ai-chat-send-button'));
}

beforeEach(() => {
  mockDocuments.clear();
  mockFailSession = false;
  jest.spyOn(goalModule, 'todayInVietnam').mockReturnValue(TODAY);
});
afterEach(() => jest.restoreAllMocks());

describe('saving at the end of the day', () => {
  it('puts the goal of the finished day into the jar once and only tells the student', async () => {
    signIn();
    const view = await open('/savings');
    expect(await screen.findByTestId('day-savings-sheet')).toBeVisible();
    expect(within(screen.getByTestId(`day-result-${YESTERDAY}`)).getByText('Heo tự cất 48.388 ₫')).toBeVisible();
    expect(screen.getByText('Chuỗi đút heo: 1 ngày')).toBeVisible();
    // What was left over is spread over the days until the end of the month.
    expect(screen.getByText('Hôm nay bạn chi tối đa 145.161 ₫.')).toBeVisible();
    await fireEvent.press(screen.getByTestId('day-savings-done'));
    await waitFor(() => expect(screen.queryByTestId('day-savings-sheet')).toBeNull());
    expect(session().dayClose).toMatchObject({ closedThrough: YESTERDAY, limits: { [YESTERDAY]: 136_363 }, unseen: [] });

    await view.unmount();
    await open('/savings');
    await screen.findByTestId('auto-save-card');
    expect(screen.queryByTestId('day-savings-sheet')).toBeNull();
    expect(deposits()).toEqual([`auto-${YESTERDAY} ${YESTERDAY} 48388`]);
  });

  it('settles every missed day separately', async () => {
    signIn({ dayClose: { ...START, closedThrough: '2026-12-18' }, transactions: [spent('a', 400_000, '2026-12-20')] });
    await open('/savings');
    await screen.findByTestId('day-savings-sheet');
    expect(within(screen.getByTestId('day-result-2026-12-20')).getByText(/mất chuỗi/)).toBeVisible();
    expect(deposits().map((row) => row.split(' ')[1])).toEqual([YESTERDAY, '2026-12-19']);
  });

  it('asks on a short day; saving the rest keeps the streak', async () => {
    signIn({ transactions: [spent('a', 110_000)] });
    await open('/savings');
    const save = (await screen.findAllByTestId(`short-day-save-${YESTERDAY}`))[0];
    expect(deposits()).toEqual([]);
    expect(within(save).getByText('Hôm nay chi tối đa 136.363 ₫, giữ chuỗi')).toBeVisible();
    await fireEvent.press(save);
    await waitFor(() => expect(deposits()).toEqual([`auto-${YESTERDAY}-rest ${YESTERDAY} 26363`]));
    await waitFor(() => expect(session().dayClose?.pending).toEqual([]));
    expect(screen.getByText('Chuỗi đút heo: 1 ngày')).toBeVisible();
  });

  it('asks on a short day; keeping the rest ends the streak and raises the limit', async () => {
    signIn({ transactions: [spent('a', 110_000)] });
    await open('/savings');
    const carry = (await screen.findAllByTestId(`short-day-carry-${YESTERDAY}`))[0];
    expect(within(carry).getByText('Hôm nay chi tối đa 139.000 ₫, ngày đó mất chuỗi')).toBeVisible();
    await fireEvent.press(carry);
    await waitFor(() => expect(session().dayClose?.pending).toEqual([]));
    expect(deposits()).toEqual([]);
    expect(session().dayLimits).toBeUndefined();
  });

  it('gives the rest to today when the student chose a daily limit', async () => {
    signIn({ transactions: [spent('a', 90_000)], session: { dailySpendTargetVnd: 100_000 } });
    await open('/savings');
    await fireEvent.press((await screen.findAllByTestId(`short-day-carry-${YESTERDAY}`))[0]);
    await waitFor(() => expect(session().dayLimits).toEqual({ [TODAY]: 110_000 }));
  });

  it('keeps an unanswered day on the savings screen', async () => {
    signIn({ transactions: [spent('a', 110_000)] });
    await open('/savings');
    await screen.findByTestId('day-savings-sheet');
    await fireEvent.press(screen.getByTestId('day-savings-done'));
    await waitFor(() => expect(screen.queryByTestId('day-savings-sheet')).toBeNull());
    expect(within(screen.getByTestId('auto-save-card')).getByTestId(`short-day-${YESTERDAY}`)).toBeVisible();
    expect(session().dayClose?.pending).toHaveLength(1);
  });

  it('asks once before it saves anything, and accepts a no', async () => {
    signIn({ dayClose: { ...START, autoSave: null } });
    await open('/savings');
    await fireEvent.press(await screen.findByTestId('auto-save-off'));
    await waitFor(() => expect(session().dayClose?.autoSave).toBe(false));
    expect(screen.queryByTestId('day-savings-sheet')).toBeNull();
    expect(deposits()).toEqual([]);
  });

  it('says so when a day could not be settled, and a retry does not save the money twice', async () => {
    signIn();
    mockFailSession = true;
    await open('/savings');
    expect(await screen.findByTestId('day-close-error')).toBeVisible();
    mockFailSession = false;
    await fireEvent.press(screen.getByTestId('day-close-retry'));
    await waitFor(() => expect(session().dayClose?.closedThrough).toBe(YESTERDAY));
    expect(deposits()).toEqual([`auto-${YESTERDAY} ${YESTERDAY} 48388`]);
  });

  it('shows the streak on the calendar', async () => {
    signIn({ dayClose: { ...START, closedThrough: '2026-12-18' } });
    await open('/stats');
    await fireEvent.press(await screen.findByTestId('day-savings-done'));
    expect(screen.getByText('Chuỗi 3 ngày đút heo')).toBeVisible();
    expect(screen.getByTestId('calendar-cell-2026-12-20').props.accessibilityLabel).toContain('đã đút heo');
    // Saturday to Sunday is one bridge; a new week starts a new row.
    expect(screen.getByTestId('streak-link-2026-12-19')).toBeTruthy();
    expect(screen.queryByTestId('streak-link-2026-12-20')).toBeNull();
  });
});

describe('monthly pay and bills', () => {
  const settled: DayCloseState = { ...START, closedThrough: YESTERDAY };
  const rent = { title: 'Tiền trọ', kind: 'expense', amountVnd: 400_000, monthDay: 28 } as const;

  it('starts the account with its pay and bills in the ledger and the jar outside this month', async () => {
    await open('/stats');
    await fireEvent(await screen.findByTestId('setup-sample-switch'), 'valueChange', false);
    await fireEvent.press(screen.getByTestId('setup-submit'));
    await waitFor(() => expect(ledger()?.transactions).toHaveLength(2));
    expect(ledger().transactions.map(({ note, date, fixed }) => `${note} ${date} ${fixed}`).sort()).toEqual([
      'Khoản cố định hằng tháng 2026-12-05 true', 'Lương tháng 2026-12-01 true',
    ]);
    // 5,500,000 pay − 1,500,000 bills; the 1,200,000 in the jar were there before.
    await waitFor(() => expect(screen.getByTestId('balance-amount-display')).toHaveTextContent('4.000.000 ₫'));
    expect(screen.getByTestId('monthly-total-spent')).toHaveTextContent('1.500.000 ₫');
    expect(screen.getByTestId('monthly-total-income')).toHaveTextContent('+5.500.000 ₫');
    expect(screen.getByTestId('days-over-budget')).toHaveTextContent('0 ngày');
    expect(screen.getByTestId('payday-2026-12-01')).toBeTruthy();
    expect(screen.getByTestId('bill-2026-12-05')).toBeTruthy();
    expect(session().dayClose?.autoSave).toBe(true);
  });

  it('protects an unpaid bill, may go below zero, and says why', async () => {
    signIn({
      dayClose: settled,
      planner: { hasFixedItems: true, plans: [newFixedItem('f1', { ...rent, amountVnd: 1_600_000 }, '2026-12-01')] },
    });
    await open('/stats');
    expect(await screen.findByTestId('balance-amount-display')).toHaveTextContent('-100.000 ₫');
    expect(screen.getByTestId('balance-status')).toHaveTextContent('Heo và khoản cố định đang giữ nhiều hơn số tiền bạn có');
  });

  it('sets the payday on the plans screen, and the financial month follows it', async () => {
    signIn({ dayClose: settled });
    await open('/plans');
    await fireEvent.press(await screen.findByTestId('fixed-set-salary'));
    await fireEvent.changeText(screen.getByTestId('fixed-amount'), '6000000');
    await fireEvent.press(screen.getByTestId('month-day-25'));
    await fireEvent.press(screen.getByTestId('fixed-editor-submit'));
    await waitFor(() => expect(planner().plans).toEqual([expect.objectContaining({ id: SALARY_ID, monthDay: 25, amountVnd: 6_000_000 })]));
    expect(await screen.findByText('Ngày 25, lần tới 25/12')).toBeVisible();
  });

  it('shows the pay as the income of the profile', async () => {
    signIn({ dayClose: settled, planner: { hasFixedItems: true, plans: [newFixedItem(SALARY_ID, { title: 'Lương tháng', kind: 'income', amountVnd: 7_000_000, monthDay: 25 }, TODAY)] } });
    await open('/profile');
    expect(await screen.findByText('7.000.000 ₫')).toBeVisible();
  });
});

describe('the assistant changes what the student can change', () => {
  beforeEach(() => signIn({ dayClose: { ...START, closedThrough: YESTERDAY } }));

  it('changes the name and school only after the student agrees', async () => {
    await open('/ai-chat');
    await say('đổi tên thành Trần Minh An');
    expect(await screen.findByText('Nguyễn Minh Anh → Trần Minh An')).toBeVisible();
    expect(session().profile?.fullName).toBe('Nguyễn Minh Anh');
    await fireEvent.press(screen.getByTestId('action-confirm'));
    await waitFor(() => expect(session().profile?.fullName).toBe('Trần Minh An'));
    expect(session().profile?.schoolSubtitle).toBe(DEFAULT_STUDENT_PROFILE.schoolSubtitle);
  });

  it('sets the payday and turns the automatic saving off', async () => {
    await open('/ai-chat');
    await say('lương tháng 6 triệu ngày 25');
    await fireEvent.press(await screen.findByTestId('action-confirm'));
    await waitFor(() => expect(planner().plans).toEqual([expect.objectContaining({ id: SALARY_ID, monthDay: 25, amountVnd: 6_000_000 })]));
    await say('tắt tự động đút heo');
    const card = await screen.findByTestId('action-card-set_auto_save');
    await fireEvent.press(within(card).getByTestId('action-confirm'));
    await waitFor(() => expect(session().dayClose?.autoSave).toBe(false));
  });
});
