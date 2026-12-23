import type { ChatAction, CoachingNudgeItem, SavingsMovementResponse } from '../src/api/contracts';
import { restingPlace, settingsForDrop } from '../src/components/assistant/AssistantBubble';
import { toSolution } from '../src/components/solutions/useSolutions';
import { type ActionContext, describeAction, fromChatAction } from '../src/planner/appActions';
import { buildPlan, buildSolutions, describePlan, planActions } from '../src/planner/solutions';
import type { Habit, PlannedEntry } from '../src/planner/types';
import { readLedgerDocument, readSessionDocument } from '../src/session/documents';
import { buildSavingsPlan } from '../src/savings/plan';
import type { Transaction } from '../src/types/transaction';

const TODAY = '2026-12-22';
const habit: Habit = {
  id: 'h1', title: 'Trà sữa', categoryId: 'food', amountVnd: 35_000, weekdays: [1, 2, 3, 4], partOfDay: null, source: 'user',
  status: 'active', updatedAt: '2026-12-01T00:00:00.000Z',
};
const context = (extra: Partial<ActionContext> = {}): ActionContext => ({
  today: TODAY, habits: [], dailyLimitVnd: 150_000, usualDailyLimitVnd: 150_000, calculatedDailyVnd: 150_000,
  goal: { title: 'Mua laptop', targetVnd: 2_000_000, deadline: '2027-01-21' },
  money: {
    savedVnd: 500_000, savedTodayVnd: 50_000, allocatableVnd: 1_500_000, safeToSpendVnd: 1_500_000, spentTodayVnd: 0, daysRemaining: 10,
  },
  ...extra,
});
const spent = (date: string, amount: number, note = 'Ăn ngoài'): Transaction => ({
  id: `${date}-${amount}`, note, amount, date, categoryId: 'food', time: '12:00', createdAt: `${date}T05:00:00.000Z`,
});

describe('buildSolutions', () => {
  it('has nothing to say before the budget is known', () => {
    expect(buildSolutions(context({ money: null }), [spent(TODAY, 900_000)])).toEqual([]);
  });

  it('says so when there is nothing to fix', () => {
    expect(buildSolutions(context(), []).map(({ id }) => id)).toEqual(['on-track']);
  });

  it('trims the costliest habit of a category that grew', () => {
    const history = [spent('2026-12-20', 300_000), spent('2026-12-12', 100_000)];
    const [solution] = buildSolutions(context({ habits: [habit] }), history);
    expect(solution).toMatchObject({ id: 'rising-food', tone: 'warning' });
    // Four days become two, spread over the week.
    expect(solution.actions).toEqual([
      { type: 'update_habit', habitId: 'h1', draft: { title: 'Trà sữa', categoryId: 'food', amountVnd: 35_000, weekdays: [1, 3], partOfDay: null } },
    ]);
    expect(solution.steps[0]).toContain('đỡ 70.000 ₫ mỗi tuần');
  });

  it('lowers the daily limit when no habit explains the increase, and ignores small or new spending', () => {
    const [solution] = buildSolutions(context(), [spent('2026-12-20', 300_000), spent('2026-12-12', 90_000)]);
    // 210,000 more over seven days is 30,000 a day.
    expect(solution.actions).toEqual([{ type: 'set_daily_limit', amountVnd: 120_000 }]);
    expect(buildSolutions(context(), [spent('2026-12-20', 109_000), spent('2026-12-12', 90_000)])[0].id).toBe('on-track');
    expect(buildSolutions(context(), [spent('2026-12-20', 109_000)])[0].id).toBe('on-track');
  });

  it('never proposes to save more than there is', () => {
    const money = { ...context().money!, savedTodayVnd: 0, allocatableVnd: 20_500 };
    expect(planActions(buildSolutions(context({ money }), []))).toEqual([{ type: 'save_money', amountVnd: 20_000 }]);
    expect(planActions(buildSolutions(context({ money: { ...money, allocatableVnd: 0 } }), []))).toEqual([]);
    expect(planActions(buildSolutions(context({ money: { ...money, savedTodayVnd: null } }), []))).toEqual([]);
  });

  it('moves the deadline of a goal that is overdue or asks too much', () => {
    const late = buildSolutions(context({ goal: { title: 'Laptop', targetVnd: 2_000_000, deadline: '2026-12-01' } }), []);
    // 1,500,000 at 45,000 a day (30% of the allowance) takes 34 days.
    expect(late[0]).toMatchObject({ id: 'goal-too-tight', actions: [{ type: 'set_goal', deadline: '2027-01-25' }] });
    const tight = buildSolutions(context({ goal: { title: 'Laptop', targetVnd: 9_000_000, deadline: '2027-01-21' } }), []);
    expect(tight[0].id).toBe('goal-too-tight');
  });

  it('plans the rest of the month also when nothing is wrong', () => {
    const plan = buildPlan(context({ habits: [habit] }), buildSolutions(context(), []));
    expect(plan.map(({ id }) => id)).toEqual(['daily-rhythm']);
    // 1,500,000 over ten days is 150,000 a day, 50,000 of it for the goal.
    expect(plan[0].steps).toEqual([
      'Để dành 50.000 ₫ mỗi ngày, khoảng 1.500.000 ₫ mỗi tháng, cho “Mua laptop”.',
      'Chi tối đa 100.000 ₫ mỗi ngày.',
      'Các khoản quen thuộc tốn khoảng 140.000 ₫ mỗi tuần, còn 560.000 ₫ cho việc khác.',
    ]);
    expect(planActions(plan)).toEqual([{ type: 'set_daily_limit', amountVnd: 100_000 }]);
    const broke = context({ money: { ...context().money!, safeToSpendVnd: 0 } });
    expect(buildPlan(broke, buildSolutions(broke, [])).map(({ id }) => id)).not.toContain('daily-rhythm');
  });

  it('changes one setting once in a plan', () => {
    const limit = { type: 'set_daily_limit', amountVnd: 100_000 } as const;
    const base = { tone: 'info', title: 'A', problem: 'B', steps: ['C'] } as const;
    const solutions = [{ ...base, id: '1', actions: [limit] }, { ...base, id: '2', actions: [{ ...limit, amountVnd: 90_000 }] }];
    expect(planActions(solutions)).toEqual([limit]);
    expect(describePlan(solutions)).toContain('1. A\nB\n• C');
  });
});

describe('cards of the new actions', () => {
  it('shows the effect and blocks what is impossible', () => {
    expect(describeAction({ type: 'save_money', amountVnd: 100_000 }, context()).rows).toContainEqual({ label: 'Trong heo', value: '500.000 ₫ → 600.000 ₫' });
    expect(describeAction({ type: 'save_money', amountVnd: 1_500_001 }, context())).toMatchObject({ blocked: true });
    expect(describeAction({ type: 'save_money', amountVnd: 1_000 }, context({ goal: null }))).toMatchObject({ blocked: true });
    expect(describeAction({ type: 'withdraw_savings', amountVnd: 500_000 }, context()).blocked).toBeUndefined();
    expect(describeAction({ type: 'withdraw_savings', amountVnd: 500_001 }, context())).toMatchObject({ blocked: true });
  });

  it('warns about a day limit above the money that is left or below what was spent', () => {
    const dayLimit = (amountVnd: number, extra?: Partial<ActionContext>) => describeAction({ type: 'set_day_limit', date: TODAY, amountVnd }, context(extra)).warning;
    expect(dayLimit(1_500_000)).toBeUndefined();
    expect(dayLimit(1_500_001)).toContain('1.500.000');
    expect(dayLimit(40_000, { money: { ...context().money!, spentTodayVnd: 60_000 } })).toContain('60.000');
  });
});

describe('fromChatAction for the new actions', () => {
  const plan: PlannedEntry = {
    id: 'p1', title: 'Xe bus', kind: 'expense', categoryId: 'transport', amountVnd: 6_000, startDate: '2026-12-10', endDate: '2027-01-10',
    weekdays: [1, 2, 3, 4, 5, 6, 0], source: 'user', skippedDates: [], postedDates: [],
  };
  const parse = (action: ChatAction) => fromChatAction(action, { today: TODAY, habits: [], plans: [plan] });

  it('reads savings and limits and drops what does not add up', () => {
    expect(parse({ type: 'withdraw_savings', amount: 50_000, reason: ' Học phí ' })).toEqual({ type: 'withdraw_savings', amountVnd: 50_000, reason: 'Học phí' });
    expect(parse({ type: 'withdraw_savings', amount: 50_000, reason: ' ' })).toEqual({ type: 'withdraw_savings', amountVnd: 50_000 });
    expect(parse({ type: 'save_money' })).toBeNull();
    expect(parse({ type: 'set_day_limit', amount: 90_000 })).toEqual({ type: 'set_day_limit', date: TODAY, amountVnd: 90_000 });
    expect(parse({ type: 'set_day_limit', amount: 90_000, start_date: '2026-12-21' })).toBeNull();
    expect(parse({ type: 'set_day_limit' })).toBeNull();
  });

  it('finds the wrong entry by what the student said, and never by a guess', () => {
    const entries = [
      { id: 't3', title: 'Phở bò', amountVnd: 45_000, date: TODAY },
      { id: 't2', title: 'Cà phê', amountVnd: 25_000, date: TODAY },
      { id: 't1', title: 'Phở bò', amountVnd: 40_000, date: '2026-12-21' },
    ];
    const find = (action: Omit<ChatAction, 'type'>) => fromChatAction({ type: 'remove_entry', ...action }, { today: TODAY, habits: [], entries });
    expect(find({ title: 'phở' })).toEqual({ type: 'remove_entry', entry: entries[0] });
    expect(find({ title: 'phở', start_date: '2026-12-21' })).toEqual({ type: 'remove_entry', entry: entries[2] });
    expect(find({ amount: 25_000, start_date: TODAY })).toEqual({ type: 'remove_entry', entry: entries[1] });
    expect(find({ title: 'phở', amount: 25_000 })).toBeNull();
    expect(find({ title: 'bún' })).toBeNull();
    expect(find({ amount: 45_000 })).toBeNull();
    expect(find({ start_date: TODAY })).toBeNull();
  });

  it('changes only a plan that exists', () => {
    expect(parse({ type: 'update_plan', title: 'xe bus', amount: 7_000 })).toMatchObject({ planId: 'p1', draft: { amountVnd: 7_000, endDate: '2027-01-10' } });
    expect(parse({ type: 'update_plan', title: 'xe bus' })).toBeNull();
    expect(parse({ type: 'remove_plan', title: 'Xe bus' })).toEqual({ type: 'remove_plan', planId: 'p1', title: 'Xe bus' });
    expect(parse({ type: 'remove_plan', title: 'Tàu' })).toBeNull();
  });
});

describe('buildSavingsPlan', () => {
  const movement = (date: string, amount: number, kind: SavingsMovementResponse['kind'] = 'deposit'): SavingsMovementResponse => ({
    id: `${date}-${amount}-${kind}`, kind, amount, reason: kind === 'deposit' ? null : 'Khám bệnh', balance_after: 0, goal_title: 'Laptop',
    date, created_at: `${date}T01:00:00.000Z`,
  });
  const build = (savedVnd: number, movements: SavingsMovementResponse[] = [], monthStart = '2026-12-01') =>
    buildSavingsPlan({ targetVnd: 2_000_000, savedVnd, deadline: '2027-01-21', today: TODAY, movements, monthStart });

  it("keeps today's target while the student saves, and counts withdrawals", () => {
    expect(build(500_000)).toMatchObject({ dailyVnd: 50_000, monthlyVnd: 1_500_000, missingTodayVnd: 50_000, savedTodayVnd: 0, expectedDate: null });
    expect(build(520_000, [movement(TODAY, 20_000)])).toMatchObject({ dailyVnd: 50_000, missingTodayVnd: 30_000, savedTodayVnd: 20_000 });
    expect(build(550_000, [movement(TODAY, 50_000)])).toMatchObject({ missingTodayVnd: 0 });
    // With a payday, the month of the savings starts there too.
    expect(build(500_000, [movement('2026-12-10', 7_000), movement(TODAY, 20_000)], '2026-12-15')).toMatchObject({ savedThisMonthVnd: 20_000 });
    expect(build(500_000, [movement(TODAY, 20_000), movement(TODAY, 20_000, 'withdrawal')])).toMatchObject({ missingTodayVnd: 50_000, savedThisMonthVnd: 0 });
  });

  it('forecasts from at least a week of history', () => {
    expect(build(500_000, [movement('2026-12-17', 300_000)]).expectedDate).toBeNull();
    // 300,000 in ten days is 30,000 a day, so 1,500,000 takes 50 days.
    expect(build(500_000, [movement('2026-12-13', 300_000)]).expectedDate).toBe('2027-02-10');
    expect(build(500_000, [movement('2026-12-13', 300_000), movement('2026-12-14', 300_000, 'withdrawal')]).expectedDate).toBeNull();
  });

  it('asks for nothing once the goal is reached', () => {
    expect(build(2_000_000)).toMatchObject({ status: 'completed', dailyVnd: null, missingTodayVnd: 0 });
  });
});

describe('solutions from Gemini', () => {
  const nudge: CoachingNudgeItem = {
    id: 'gemini-card-1', title: 'Ăn ngoài tăng', message: 'Chi 300.000 ₫.', advice: 'Nấu ăn hai tối.', severity: 'warning', suggested_daily_cut: 40_000,
  };
  it('keeps the steps and the change the server checked', () => {
    expect(toSolution({ ...nudge, steps: ['Nấu tối thứ 2'], action: { type: 'save_money', amount: 50_000 } })).toMatchObject({
      tone: 'warning', steps: ['Nấu tối thứ 2'], actions: [{ type: 'save_money', amountVnd: 50_000 }],
    });
    expect(toSolution(nudge)).toMatchObject({ steps: ['Nấu ăn hai tối.'], actions: [] });
  });
});

describe('bubble position', () => {
  const area = { width: 360, top: 40, bottom: 640 };
  it('goes to the nearest side and comes back to the same place', () => {
    const dropped = settingsForDrop(20, 340, area);
    expect(dropped).toEqual({ side: 'left', offset: 0.5 });
    expect(restingPlace(dropped, area)).toEqual({ x: 8, y: 340 });
    expect(settingsForDrop(200, 100, area).side).toBe('right');
  });
  it('never leaves the screen, also on a smaller one', () => {
    expect(settingsForDrop(500, 5_000, area)).toEqual({ side: 'right', offset: 1 });
    expect(settingsForDrop(-90, -90, area)).toEqual({ side: 'left', offset: 0 });
    expect(restingPlace({ side: 'right', offset: 9 }, { width: 320, top: 40, bottom: 400 })).toEqual({ x: 256, y: 400 });
  });
});

describe('documents saved by earlier versions', () => {
  const old = { version: 1, profile: null, signedIn: true, dailySpendTargetVnd: null };
  it('opens them, and refuses damaged new fields', () => {
    expect(readSessionDocument(old)).toEqual(old);
    expect(() => readSessionDocument({ ...old, dayLimits: { today: 1 } })).toThrow();
    expect(() => readSessionDocument({ ...old, assistantBubble: { visible: true } })).toThrow();
    const ledger = { version: 1, transactions: [], balanceBeforeRecordedExpenses: 0, activeGoal: null, unpaidCommitments: 0, savingsReserved: 0, onboardingProfile: null };
    expect(readLedgerDocument(ledger)).toEqual(ledger);
    expect(() => readLedgerDocument({ ...ledger, savingsMovements: [{ id: 1 }] })).toThrow();
  });
});
