import type { ChatAction } from '../src/api/contracts';
import { describeAction, fromChatAction, resolveGoal } from '../src/planner/appActions';
import { buildHabitReminders } from '../src/planner/reminders';
import type { Habit } from '../src/planner/types';

const TODAY = '2026-12-22'; // Thứ ba
const habit = (extra: Partial<Habit> = {}): Habit => ({
  id: 'h1', title: 'Gửi xe', categoryId: 'transport', amountVnd: 2_000, weekdays: [0, 1, 2, 3, 4, 5, 6],
  partOfDay: 'morning', source: 'user', status: 'active', updatedAt: '2026-12-01T00:00:00.000Z', ...extra,
});
const context = { today: TODAY, habits: [habit()] };
const parse = (action: ChatAction) => fromChatAction(action, context);

describe('fromChatAction', () => {
  it('opens known screens only and keeps the place for transport', () => {
    expect(parse({ type: 'navigate', route: '/transport', destination: ' Bến Thành ' })).toMatchObject({ route: '/transport', destination: 'Bến Thành' });
    expect(parse({ type: 'navigate', route: '/admin' })).toBeNull();
    expect(parse({ type: 'navigate', route: 'toString' })).toBeNull();
  });

  it('moves a plan start out of the past and drops incomplete plans', () => {
    const plan: ChatAction = { type: 'add_plan', title: 'Đi xe bus', amount: 6_000, start_date: '2026-12-01', end_date: '2026-12-30' };
    expect(parse(plan)).toMatchObject({ type: 'add_plan', draft: { startDate: TODAY, endDate: '2026-12-30' } });
    expect(parse({ ...plan, amount: null })).toBeNull();
    expect(parse({ ...plan, end_date: '2026-12-02' })).toBeNull();
    expect(parse({ ...plan, end_date: '2026-02-31' })).toBeNull();
  });

  it('never records money dated in the future or removes an unknown habit', () => {
    expect(parse({ type: 'record', title: 'Phở', amount: 40_000, start_date: '2026-12-23' })).toBeNull();
    expect(parse({ type: 'record', title: 'Lương', amount: 40_000, kind: 'income', category: 'food' })).toMatchObject({ categoryId: 'other', date: TODAY });
    expect(parse({ type: 'remove_habit', title: 'gửi xe' })).toMatchObject({ habitId: 'h1' });
    expect(parse({ type: 'remove_habit', title: 'Trà sữa' })).toBeNull();
  });
});

describe('fromChatAction changes to what already exists', () => {
  it('changes only the details of a habit that Gemini mentioned', () => {
    expect(parse({ type: 'update_habit', title: 'gửi xe', weekdays: [4, 2] })).toEqual({
      type: 'update_habit', habitId: 'h1',
      draft: { title: 'Gửi xe', categoryId: 'transport', amountVnd: 2_000, weekdays: [2, 4], partOfDay: 'morning' },
    });
    expect(parse({ type: 'update_habit', title: 'gửi xe' })).toBeNull();
    expect(parse({ type: 'update_habit', title: 'Trà sữa', amount: 30_000 })).toBeNull();
  });

  it('sets or removes the daily limit, and never guesses between the two', () => {
    expect(parse({ type: 'set_daily_limit', amount: 150_000 })).toEqual({ type: 'set_daily_limit', amountVnd: 150_000 });
    expect(parse({ type: 'set_daily_limit', clear_limit: true })).toEqual({ type: 'set_daily_limit', amountVnd: null });
    expect(parse({ type: 'set_daily_limit' })).toBeNull();
    expect(parse({ type: 'set_daily_limit', amount: 150_000, clear_limit: true })).toBeNull();
  });
});

describe('goal and limit changes', () => {
  const goal = { title: 'Mua laptop', targetVnd: 15_000_000, deadline: '2027-10-23' };

  it('keeps what the student did not mention', () => {
    expect(resolveGoal({ type: 'set_goal', targetVnd: 20_000_000 }, { goal, today: TODAY })).toEqual({ ...goal, targetVnd: 20_000_000 });
    expect(resolveGoal({ type: 'set_goal', title: 'Du lịch' }, { goal: null, today: TODAY })).toBeNull();
  });

  it('warns when the new limit is above the budget', () => {
    const full = { ...context, goal, dailyLimitVnd: 100_000, calculatedDailyVnd: 120_000 };
    expect(describeAction({ type: 'set_daily_limit', amountVnd: 150_000 }, full).warning).toContain('120.000');
    expect(describeAction({ type: 'set_daily_limit', amountVnd: 90_000 }, full).warning).toBeUndefined();
  });
});

describe('buildHabitReminders', () => {
  it('groups habits by part of day, skips past slots and paused habits, and shows no amounts', () => {
    const reminders = buildHabitReminders(
      [habit(), habit({ id: 'h2', title: 'Cơm sườn', weekdays: [2] }), habit({ id: 'h3', title: 'Trà sữa', status: 'paused' })],
      TODAY,
      new Date(`${TODAY}T09:00:00+07:00`)
    );
    // Today's 8:00 has passed, so the first of the remaining six mornings is tomorrow.
    expect(reminders).toHaveLength(6);
    expect(reminders[0].at.toISOString()).toBe('2026-12-23T01:00:00.000Z');
    expect(reminders.every(({ body }) => body.includes('Gửi xe') && !/\d/.test(body) && !body.includes('Trà sữa'))).toBe(true);
    const early = buildHabitReminders([habit(), habit({ id: 'h2', title: 'Cơm sườn', weekdays: [2] })], TODAY, new Date(`${TODAY}T07:00:00+07:00`));
    expect(early[0].body).toContain('Gửi xe, Cơm sườn');
  });
});
