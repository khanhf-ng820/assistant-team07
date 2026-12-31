import { readCoachDocument } from '../src/coach/document';
import {
  genericDigest, hasMeal, largeAmountThreshold, learnMealWindows, mergeEntries, momentAt, nextDigests, planEntries,
  recentUsageTopics, reviewDay,
} from '../src/coach/engine';
import { type CoachDocument, EMPTY_COACH, type MealWindow } from '../src/coach/types';
import { buildCoachInboxItems } from '../src/notifications/notificationInbox';
import { addDays } from '../src/savings/goal';
import type { Transaction } from '../src/types/transaction';

const TODAY = '2026-12-22'; // Tuesday
let count = 0;
const tx = (extra: Partial<Transaction> = {}): Transaction => {
  const row = { amount: 40_000, categoryId: 'food' as const, note: 'Cơm tấm', date: TODAY, time: '12:00', ...extra };
  count += 1;
  return { id: `t${count}`, createdAt: momentAt(row.date, row.time).toISOString(), ...row };
};
const LUNCH: MealWindow = { meal: 'lunch', start: '11:30', end: '12:30', enabled: true, source: 'learned' };
const coach = (extra: Partial<CoachDocument> = {}): CoachDocument => ({
  ...EMPTY_COACH, settings: { ...EMPTY_COACH.settings, enabled: true },
  mealWindows: EMPTY_COACH.mealWindows.map((window) => (window.meal === 'lunch' ? LUNCH : window)), ...extra,
});
const plan = (document: CoachDocument, transactions: Transaction[], time = '10:00', today = TODAY) =>
  planEntries({ document, transactions, today, now: momentAt(today, time) });
const ids = (entries: { id: string }[]) => entries.map(({ id }) => id);

describe('large payments', () => {
  it('waits for enough history, then compares with the usual amounts', () => {
    const small = [30, 35, 40, 45].map((k) => tx({ amount: k * 1_000 }));
    expect(largeAmountThreshold(small, TODAY)).toBeNull();
    expect(largeAmountThreshold([...small, tx({ amount: 50_000 })], TODAY)).toBe(120_000);
    expect(largeAmountThreshold([1, 2, 3, 4, 5].map(() => tx({ amount: 10_000 })), TODAY)).toBe(100_000);
  });

  it('ignores income and fixed bills', () => {
    const rent = [1, 2, 3, 4, 5].map(() => tx({ amount: 3_000_000, fixed: true }));
    const pay = [1, 2, 3, 4, 5].map(() => tx({ amount: 9_000_000, kind: 'income' }));
    expect(largeAmountThreshold([...rent, ...pay], TODAY)).toBeNull();
  });
});

describe('meal times', () => {
  const lunches = (days: number, extra: Partial<Transaction> = {}) =>
    Array.from({ length: days }, (_, index) => tx({ date: addDays(TODAY, -index - 1), time: ['11:50', '12:05', '12:20'][index % 3], ...extra }));
  const learnedLunch = (rows: Transaction[], windows = EMPTY_COACH.mealWindows) =>
    learnMealWindows(windows, rows, TODAY).find(({ meal }) => meal === 'lunch');

  it('learns a window from food paid on at least three days', () => {
    expect(learnedLunch(lunches(2))).toMatchObject({ enabled: false, source: 'default' });
    expect(learnedLunch(lunches(6))).toEqual({ meal: 'lunch', start: '11:45', end: '12:30', enabled: true, source: 'learned' });
  });

  it('does not learn from drinks or from expenses entered on a later day', () => {
    expect(learnedLunch(lunches(6, { note: 'Trà sữa' }))).toMatchObject({ source: 'default' });
    expect(learnedLunch(lunches(6, { createdAt: momentAt(TODAY, '12:00').toISOString() }))).toMatchObject({ source: 'default' });
  });

  it('never changes a window the student edited, and keeps the same list when nothing is new', () => {
    const edited = EMPTY_COACH.mealWindows.map((window) => ({ ...window, source: 'user' as const }));
    expect(learnMealWindows(edited, lunches(6), TODAY)).toBe(edited);
    const learned = learnMealWindows(EMPTY_COACH.mealWindows, lunches(6), TODAY);
    expect(learnMealWindows(learned, lunches(6), TODAY)).toBe(learned);
  });

  it.each([
    [{ time: '12:45' }, true],
    [{ time: '15:30', note: 'Bún bò ăn trưa' }, true],
    [{ time: '12:00', note: 'Cà phê sữa' }, false],
    [{ time: '12:00', note: 'Mua đồ ăn tối' }, false],
    [{ time: '12:00', categoryId: 'transport' as const, note: 'Grab' }, false],
    [{ time: '18:30' }, false],
  ])('recognises lunch in %p: %p', (extra, expected) => {
    expect(hasMeal([tx(extra)], LUNCH)).toBe(expected);
  });
});

describe('the day review', () => {
  const history = Array.from({ length: 10 }, (_, index) => tx({ date: addDays(TODAY, -index - 1), amount: 100_000 }));

  it('speaks only when the day looks incomplete or unusual', () => {
    expect(reviewDay(history, TODAY, [])?.title).toBe('Hôm nay CARENTA chưa thấy khoản chi nào');
    expect(reviewDay([...history, tx({ amount: 20_000 })], TODAY, [])?.title).toBe('Hôm nay bạn ghi ít hơn hẳn mọi ngày');
    expect(reviewDay([...history, tx({ amount: 300_000 })], TODAY, [])?.title).toBe('Chi tiêu hôm nay khác hẳn mọi ngày');
    expect(reviewDay([...history, tx({ amount: 95_000 })], TODAY, [LUNCH])).toBeNull();
    expect(reviewDay([...history, tx({ amount: 95_000, time: '08:00' })], TODAY, [LUNCH])?.title).toBe('Hôm nay chưa thấy bữa trưa');
  });

  it('does not compare with a history that is too short', () => {
    expect(reviewDay([...history.slice(0, 3), tx({ amount: 5_000 })], TODAY, [])).toBeNull();
  });
});

describe('digests', () => {
  it('ends weeks on Sunday and sends one digest when periods end together', () => {
    expect(nextDigests('2026-12-22')).toEqual([{ period: 'week', end: '2026-12-27' }, { period: 'year', end: '2026-12-31' }]);
    expect(nextDigests('2027-01-31')).toEqual([{ period: 'month', end: '2027-01-31' }, { period: 'year', end: '2027-12-31' }]);
    expect(nextDigests('2028-02-10')).toContainEqual({ period: 'month', end: '2028-02-29' });
  });
});

describe('the plan', () => {
  it('plans nothing while switched off', () => {
    expect(plan({ ...coach(), settings: EMPTY_COACH.settings }, [])).toEqual([]);
  });

  it('prepares a week for when the app stays closed', () => {
    const entries = plan(coach(), []);
    expect(entries.filter(({ kind }) => kind === 'meal')).toHaveLength(7);
    expect(entries.filter(({ kind }) => kind === 'day_review')).toHaveLength(7);
    expect(entries.find(({ id }) => id === `meal-lunch-${TODAY}`)?.at).toBe(momentAt(TODAY, '12:45').toISOString());
    expect(entries.find(({ id }) => id === `review-${TODAY}`)?.at).toBe(momentAt(TODAY, '21:00').toISOString());
    expect(entries.find(({ kind }) => kind === 'digest')).toMatchObject({ ...genericDigest('week'), at: momentAt('2026-12-27', '20:30').toISOString() });
  });

  it('drops today\'s reminder once lunch is recorded, and never plans the past', () => {
    expect(ids(plan(coach(), [tx()]))).not.toContain(`meal-lunch-${TODAY}`);
    expect(ids(plan(coach(), [], '13:00'))).not.toContain(`meal-lunch-${TODAY}`);
  });

  it('lets AI cancel a reminder or write its text, and follows each switch', () => {
    const id = `meal-lunch-${TODAY}`;
    const verdict = (notify: boolean, title: string | null) => ({ [id]: { key: 'k', notify, title, body: title } });
    expect(ids(plan(coach({ verdicts: verdict(false, null) }), []))).not.toContain(id);
    expect(plan(coach({ verdicts: verdict(true, 'Trưa nay ăn gì?') }), []).find((entry) => entry.id === id)).toMatchObject({ title: 'Trưa nay ăn gì?', writtenBy: 'ai' });
    const { settings } = coach();
    const off = coach({ settings: { ...settings, kinds: { ...settings.kinds, meal: false } } });
    expect(plan(off, []).some(({ kind }) => kind === 'meal')).toBe(false);
  });

  it('keeps delivered reminders as history and replaces the rest', () => {
    const [old, next] = plan(coach(), []);
    const merged = mergeEntries([{ ...old, id: 'delivered', at: momentAt(TODAY, '08:00').toISOString() }, next], [old], momentAt(TODAY, '10:00'));
    expect(ids(merged)).toEqual(['delivered', old.id]);
  });
});

it('never lets daily reminders push a digest out of the history', () => {
  const entry = plan(coach(), [])[0];
  const daily = Array.from({ length: 60 }, (_, index) => ({ ...entry, id: `d${index}`, at: momentAt(TODAY, '08:00').toISOString() }));
  const digest = { ...entry, id: 'digest-month-2026-06-30', kind: 'digest' as const, at: momentAt('2026-06-30', '20:30').toISOString() };
  const merged = mergeEntries([digest, ...daily], [], momentAt(TODAY, '10:00'));
  expect(merged).toHaveLength(41);
  expect(ids(merged)).toContain(digest.id);
});

describe('app usage limits', () => {
  const now = momentAt(TODAY, '10:00');
  it('waits a week before the same topic and sends at most two a week', () => {
    const at = (days: number) => momentAt(addDays(TODAY, -days), '10:00').toISOString();
    expect(recentUsageTopics({ game_spending: at(7), shopping_spree: at(3) }, now)).toEqual(['shopping_spree']);
    expect(recentUsageTopics({ game_spending: at(6), shopping_spree: at(3) }, now)).toBeNull();
  });
});

describe('storage and inbox', () => {
  it('reads its own document and refuses one it does not understand', () => {
    expect(readCoachDocument(null)).toBe(EMPTY_COACH);
    const saved = JSON.parse(JSON.stringify(coach({ entries: plan(coach(), []) })));
    expect(readCoachDocument(saved)).toEqual(saved);
    expect(() => readCoachDocument({ ...saved, version: 2 })).toThrow();
    expect(() => readCoachDocument({ ...saved, mealWindows: [] })).toThrow();
    expect(() => readCoachDocument({ ...saved, entries: [{ id: 1 }] })).toThrow();
  });

  it('lists only what was delivered, newest first, in Vietnamese time', () => {
    const [entry] = plan(coach(), []);
    const at = (date: string, time: string, id: string) => ({ ...entry, id, at: momentAt(date, time).toISOString() });
    const items = buildCoachInboxItems(
      [at(addDays(TODAY, -5), '21:00', 'a'), at(addDays(TODAY, -1), '21:00', 'b'), at(TODAY, '06:30', 'c'), at(TODAY, '21:00', 'later')],
      TODAY, momentAt(TODAY, '10:00')
    );
    expect(items.map(({ id, group }) => [id, group])).toEqual([['coach-c', 'today'], ['coach-b', 'yesterday'], ['coach-a', 'earlier']]);
    expect(items[0]).toMatchObject({ timestampLabel: '06:30', category: 'reminder', isUnread: true, targetRoute: '/capture/manual' });
  });
});
