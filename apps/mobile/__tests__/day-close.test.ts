import type { SavingsMovementResponse } from '../src/api/contracts';
import { newFixedItem, SALARY_ID } from '../src/planner/fixedItems';
import { buildLiveInboxItems } from '../src/notifications/notificationInbox';
import { buildLocalSpendingReport } from '../src/reports/spendingReport';
import { closeDay, type DayInput, EMPTY_DAY_CLOSE, nextDayToClose, recordClosedDay } from '../src/savings/dayClose';
import { buildStreak } from '../src/savings/streak';
import type { Transaction } from '../src/types/transaction';

const DAY = '2026-12-21'; // Eleven days left in December, this one included.
const tx = (date: string, amount: number, extra: Partial<Transaction> = {}): Transaction => ({
  id: `${date}-${amount}`, date, amount, note: 'Cơm', categoryId: 'food', time: '12:00', createdAt: `${date}T05:00:00.000Z`, ...extra,
});
const move = (date: string, amount: number, kind: 'deposit' | 'withdrawal' = 'deposit'): SavingsMovementResponse => ({
  id: `${kind}-${date}-${amount}`, kind, amount, reason: kind === 'withdrawal' ? 'Khám bệnh' : null, balance_after: 0, goal_title: 'Laptop',
  date, created_at: `${date}T05:00:00.000Z`,
});
/** 3,300,000 free over eleven days is 300,000 a day; 620,000 still to save in 31 days is 20,000 a day. */
const input = (changes: Partial<DayInput> = {}): DayInput => ({
  date: DAY, cashVnd: 3_800_000, unpaidVnd: 0, transactions: [], movements: [], plans: [], ownLimitVnd: null,
  goal: { target_amount: 1_120_000, allocated_amount: 500_000, deadline: '2027-01-21', created_at: '2026-12-01T00:00:00.000Z' },
  ...changes,
});

describe('closing a day', () => {
  it('saves exactly the goal of the day when enough is left', () => {
    expect(closeDay(input())).toMatchObject({ status: 'saved', amountVnd: 20_000, targetVnd: 20_000, limitVnd: 300_000 });
  });

  it('asks when less than the goal is left, and saves nothing when nothing is', () => {
    const spent = (amount: number) => input({ cashVnd: 3_800_000 - amount, transactions: [tx(DAY, amount)] });
    expect(closeDay(spent(285_000))).toMatchObject({ status: 'short', amountVnd: 15_000, limitVnd: 300_000 });
    expect(closeDay(spent(300_000))).toMatchObject({ status: 'none', amountVnd: 0 });
    expect(closeDay(spent(450_000))).toMatchObject({ status: 'none', amountVnd: 0 });
  });

  it('looks at the day as it was, not at what happened later', () => {
    const later = [tx('2026-12-22', 100_000), tx('2026-12-22', 700_000, { kind: 'income' })];
    expect(closeDay(input({ cashVnd: 4_400_000, transactions: later }))).toMatchObject({ limitVnd: 300_000, amountVnd: 20_000 });
    const savedLater = input({ movements: [move('2026-12-22', 50_000)], goal: { ...input().goal!, allocated_amount: 550_000 } });
    expect(closeDay(savedLater)).toMatchObject({ limitVnd: 300_000, targetVnd: 20_000 });
  });

  it('never saves money that was spent before the app was opened again', () => {
    const later = [tx('2026-12-23', 3_290_000)];
    expect(closeDay(input({ cashVnd: 510_000, transactions: later }))).toMatchObject({ status: 'short', amountVnd: 10_000 });
    expect(closeDay(input({ cashVnd: 400_000, transactions: [tx('2026-12-23', 3_400_000)] }))).toMatchObject({ status: 'none' });
  });

  it('counts what the student already saved that day', () => {
    const goal = { ...input().goal!, allocated_amount: 512_000 };
    expect(closeDay(input({ goal, movements: [move(DAY, 12_000)] }))).toMatchObject({ status: 'saved', amountVnd: 8_000, targetVnd: 20_000 });
    const enough = { ...goal, allocated_amount: 530_000 };
    expect(closeDay(input({ goal: enough, movements: [move(DAY, 30_000)] }))).toMatchObject({ status: 'saved', amountVnd: 0 });
  });

  it('leaves bills out of the spending of the day, and follows the payday', () => {
    const rent = { ...newFixedItem('f1', { title: 'Trọ', kind: 'expense', amountVnd: 1_000_000, monthDay: 21 }, '2026-12-01'), postedDates: [DAY] };
    const paid = input({ cashVnd: 2_800_000, transactions: [tx(DAY, 1_000_000, { fixed: true })], plans: [rent], goal: { ...input().goal! } });
    expect(closeDay(paid)).toMatchObject({ status: 'saved', limitVnd: Math.floor(2_300_000 / 11) });
    const salary = newFixedItem(SALARY_ID, { title: 'Lương', kind: 'income', amountVnd: 1, monthDay: 23 }, '2026-12-01');
    expect(closeDay(input({ plans: [salary] })).limitVnd).toBe(1_650_000);
  });

  it('uses the limit the student set, and asks nothing without a goal or before the goal existed', () => {
    expect(closeDay(input({ ownLimitVnd: 50_000, transactions: [tx(DAY, 40_000)] }))).toMatchObject({ status: 'short', amountVnd: 10_000 });
    expect(closeDay(input({ goal: null }))).toMatchObject({ status: 'no_goal', limitVnd: Math.floor(3_800_000 / 11) });
    expect(closeDay(input({ goal: { ...input().goal!, created_at: '2026-12-21T17:30:00.000Z' } }))).toMatchObject({ status: 'no_goal' });
  });

  it('goes through missed days in order and stops at today', () => {
    const state = { ...EMPTY_DAY_CLOSE, autoSave: true, closedThrough: '2026-12-20' };
    expect(nextDayToClose(EMPTY_DAY_CLOSE, '2026-12-23')).toBeNull();
    expect(nextDayToClose(state, '2026-12-23')).toBe('2026-12-21');
    const next = recordClosedDay(state, { date: DAY, status: 'short', amountVnd: 5_000, targetVnd: 20_000, limitVnd: 300_000 });
    expect(next).toMatchObject({ closedThrough: DAY, limits: { [DAY]: 300_000 }, pending: [{ date: DAY, amountVnd: 5_000 }] });
    expect(nextDayToClose({ ...state, closedThrough: '2026-12-22' }, '2026-12-23')).toBeNull();
    expect(nextDayToClose({ ...state, closedThrough: '2025-01-01' }, '2026-12-23')).toBe('2026-10-22');
    // Saving by hand: the limits are kept, but there is nothing to report.
    expect(recordClosedDay({ ...state, autoSave: false }, { date: DAY, status: 'none', amountVnd: 0, targetVnd: 1, limitVnd: 1 }).unseen).toEqual([]);
  });
});

it('keeps monthly bills out of everything that judges daily spending', () => {
  const rent = tx('2026-12-22', 1_500_000, { fixed: true, note: 'Tiền trọ' });
  const lunch = tx('2026-12-22', 40_000);
  const report = buildLocalSpendingReport([rent, lunch, tx('2026-12-22', 6_000_000, { kind: 'income', fixed: true })], 'week', '2026-12-22');
  expect(report).toMatchObject({ total_expense: 40_000, total_income: 0 });
  const inbox = buildLiveInboxItems({
    today: '2026-12-22', isBudgetAvailable: true, remainingBalance: 1, dailyLimitVnd: 100_000, goal: null, suggestions: [], upcoming: [],
    transactions: [rent, lunch],
  });
  expect(inbox.map(({ id }) => id)).not.toContain('live-over-2026-12-22');
  expect(inbox[0].body).toContain('Bạn đã chi 40.000 ₫ hôm nay');
});

it('tells about a day that waits and about what was saved yesterday', () => {
  const items = buildLiveInboxItems({
    today: '2026-12-22', isBudgetAvailable: true, remainingBalance: 1, dailyLimitVnd: 100_000, goal: null, suggestions: [], upcoming: [], transactions: [],
    savings: { waiting: [{ date: DAY, status: 'short', amountVnd: 15_000, targetVnd: 20_000 }], savedYesterdayVnd: 20_000 },
  });
  expect(items.find(({ id }) => id === `live-short-${DAY}`)).toMatchObject({ isUnread: true, targetRoute: '/savings', body: expect.stringContaining('15.000 ₫') });
  expect(items.find(({ id }) => id === 'live-saved-2026-12-22')?.body).toBe('Hôm qua có 20.000 ₫ vào heo.');
});

describe('streak', () => {
  const TODAY = '2026-12-23';
  it('counts days with a deposit of any size and breaks on a finished day without one', () => {
    const days = ['2026-12-18', '2026-12-19', '2026-12-20', '2026-12-22'].map((date) => move(date, 1_000));
    expect(buildStreak(days, [], TODAY)).toMatchObject({ current: 1, best: 3 });
    expect(buildStreak([...days, move('2026-12-21', 5)], [], TODAY)).toMatchObject({ current: 5, best: 5 });
    expect(buildStreak([], [], TODAY)).toMatchObject({ current: 0, best: 0 });
  });

  it('is not ended by today or by a day that waits for an answer, nor kept by a withdrawal', () => {
    const days = [move('2026-12-20', 1_000), move('2026-12-21', 1_000)];
    expect(buildStreak(days, ['2026-12-22'], TODAY).current).toBe(2);
    expect(buildStreak(days, [], TODAY).current).toBe(0);
    expect(buildStreak([...days, move('2026-12-22', 1_000, 'withdrawal')], [], TODAY).current).toBe(0);
  });
});
