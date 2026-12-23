import { readFileSync } from 'fs';
import { join } from 'path';
import { interpretCommand } from '../src/planner/commands';
import {
  analyzeHabits,
  buildSuggestions,
  countOccurrences,
  isAnalysisDue,
  occurrencesBetween,
  resolveHabitAmount,
  suggestUnknownAmount,
} from '../src/planner/engine';
import { EMPTY_PLANNER_DATA, type Habit, type PlannedEntry, type PlannerData } from '../src/planner/types';
import { extractTitle, findAmount, findDateRange, findWeekdays, foldVietnamese, weekdayOf } from '../src/planner/vietnamese';
import { addDays } from '../src/savings/goal';
import type { Transaction } from '../src/types/transaction';

const TODAY = '2026-12-22'; // Thứ ba
const NOW = '2026-12-22T01:00:00.000Z';

const amountOf = (text: string) => findAmount(foldVietnamese(text))?.value ?? null;
const daysOf = (text: string) => findWeekdays(text.normalize('NFC'), foldVietnamese(text));

function tx(date: string, note: string, amount: number, extra: Partial<Transaction> = {}): Transaction {
  return { id: `${date}-${note}`, amount, categoryId: 'food', note, date, time: '07:30', createdAt: `${date}T00:30:00.000Z`, ...extra };
}

const habit = (overrides: Partial<Habit> = {}): Habit => ({
  id: 'h1', title: 'Gửi xe', categoryId: 'transport', amountVnd: 2_000, weekdays: [0, 1, 2, 3, 4, 5, 6],
  partOfDay: 'morning', source: 'user', status: 'active', updatedAt: NOW, ...overrides,
});

describe('Vietnamese amounts, days and dates', () => {
  test.each([
    ['gửi xe 2k', 2_000], ['cơm sườn 35 nghìn', 35_000], ['35.000đ', 35_000], ['tiền trọ 1tr5', 1_500_000],
    ['trà sữa 45k', 45_000], ['2k5', 2_500], ['1,5 triệu', 1_500_000], ['1 triệu rưỡi', 1_500_000],
    ['hai mươi lăm nghìn', 25_000], ['một trăm hai mươi nghìn', 120_000], ['mười lăm triệu', 15_000_000],
    ['sáu nghìn xe bus', 6_000], ['1 triệu 200 nghìn', 1_200_000], ['gui xe 5000', 5_000], ['3 tuần tới 6k', 6_000],
  ])('%s', (text, expected) => expect(amountOf(text)).toBe(expected));

  test.each(['thứ 5 nào cũng đi cafe', 'ngày 25/12/2026', 'năm 2027', 'ba tuần tới', 'xin chào'])(
    'does not read money in "%s"',
    (text) => expect(amountOf(text)).toBeNull()
  );

  test('weekdays, ranges and repetition', () => {
    expect(daysOf('sáng thứ 3 ăn cơm sườn')).toMatchObject({ weekdays: [2], recurring: false });
    expect(daysOf('thứ 5 nào mình cũng đi chơi')).toMatchObject({ weekdays: [4], recurring: true });
    expect(daysOf('hằng ngày gửi xe')).toMatchObject({ weekdays: [1, 2, 3, 4, 5, 6, 0], recurring: true });
    expect(daysOf('thứ hai đến thứ sáu').weekdays).toEqual([1, 2, 3, 4, 5]);
    expect(daysOf('cuối tuần nào cũng xem phim')).toMatchObject({ weekdays: [6, 0], recurring: true });
    expect(daysOf('mỗi chủ nhật').weekdays).toEqual([0]);
    // "thu 5 triệu" is money received, not Thursday.
    expect(daysOf('thu 5 triệu tiền lương').weekdays).toEqual([]);
  });

  test('date ranges', () => {
    const range = (text: string) => {
      const folded = foldVietnamese(text);
      return findDateRange(folded, TODAY, findWeekdays(text, folded).weekdays);
    };
    expect(range('3 tuần tới')).toMatchObject({ startDate: '2026-12-23', endDate: '2027-01-12', isRange: true });
    expect(range('trong ba tuần')).toMatchObject({ endDate: '2027-01-12' });
    expect(range('ngày mai')).toMatchObject({ startDate: '2026-12-23', endDate: '2026-12-23', isRange: false });
    expect(range('tháng sau')).toMatchObject({ startDate: '2027-01-01', endDate: '2027-01-31' });
    expect(range('thứ 7 tuần sau')).toMatchObject({ startDate: '2027-01-02', endDate: '2027-01-02' });
    expect(range('đến ngày 30/1')).toMatchObject({ endDate: '2027-01-30', isRange: true });
    expect(range('ngày 25')).toMatchObject({ startDate: '2026-12-25' });
    expect(range('ngày 5')).toMatchObject({ startDate: '2027-01-05' });
    expect(range('thứ 6 này')).toMatchObject({ startDate: '2026-12-25' });
    expect(range('ăn trưa')).toBeNull();
  });

  test('title drops amounts and filler words and keeps accents', () => {
    const text = 'Mình trả tiền xe bus 6k';
    const amount = findAmount(foldVietnamese(text))!;
    expect(extractTitle(text, [amount])).toBe('Xe bus');
  });
});

describe('chat and voice commands', () => {
  const context = { today: TODAY, habits: [habit({ id: 'tea', title: 'Trà sữa' }), habit()] };
  const run = (text: string) => interpretCommand(text, context);
  const action = (text: string) => {
    const result = run(text);
    return result?.type === 'action' ? result.action : result;
  };

  test('future spending: every day for the next three weeks', () => {
    expect(action('3 tuần tới mỗi ngày mình trả 6k tiền xe bus')).toEqual({
      type: 'add_plan',
      draft: {
        title: 'Xe bus', kind: 'expense', categoryId: 'transport', amountVnd: 6_000,
        startDate: '2026-12-23', endDate: '2027-01-12', weekdays: [1, 2, 3, 4, 5, 6, 0],
      },
    });
    expect(action('ngày mai mua sách 120k')).toMatchObject({
      type: 'add_plan', draft: { title: 'Mua sách', amountVnd: 120_000, startDate: '2026-12-23', endDate: '2026-12-23' },
    });
    expect(action('tháng sau nhận lương 3 triệu')).toMatchObject({ type: 'add_plan', draft: { kind: 'income', amountVnd: 3_000_000 } });
  });

  test('asks for a missing price instead of inventing one', () => {
    expect(run('3 tuần tới mỗi ngày đi xe bus')).toMatchObject({ type: 'ask', question: expect.stringContaining('bao nhiêu') });
  });

  test('habits: add, unknown price, change, remove, open', () => {
    expect(action('Sáng thứ 3 nào mình cũng ăn cơm sườn 35k')).toMatchObject({
      type: 'add_habit', draft: { title: 'Ăn cơm sườn', categoryId: 'food', amountVnd: 35_000, weekdays: [2], partOfDay: 'morning' },
    });
    expect(action('Sáng thứ 3 hay ăn cơm sườn 35k')).toMatchObject({
      type: 'add_habit', draft: { title: 'Ăn cơm sườn', amountVnd: 35_000, weekdays: [2], partOfDay: 'morning' },
    });
    expect(action('sáng thứ 5 mình thường đi chơi')).toMatchObject({ type: 'add_habit', draft: { amountVnd: null, weekdays: [4] } });
    // Without a routine word, or with "tới", the same sentence is one planned day.
    expect(action('sáng thứ 6 ăn cơm sườn 35k')).toMatchObject({ type: 'add_plan' });
    expect(action('sáng thứ 6 tới mình hay ăn cơm sườn 35k')).toMatchObject({ type: 'add_plan' });
    expect(action('Sáng thứ 5 nào mình cũng đi chơi')).toMatchObject({
      type: 'add_habit', draft: { amountVnd: null, weekdays: [4], partOfDay: 'morning' },
    });
    expect(action('đổi gửi xe thành 3k')).toMatchObject({ type: 'update_habit', habitId: 'h1', draft: { amountVnd: 3_000 } });
    expect(action('mình không uống trà sữa nữa')).toEqual({ type: 'remove_habit', habitId: 'tea', title: 'Trà sữa' });
    expect(action('mở thói quen')).toMatchObject({ type: 'navigate', route: '/habits' });
  });

  test('opens features', () => {
    expect(action('xe giá rẻ')).toMatchObject({ type: 'navigate', route: '/transport' });
    expect(action('tìm xe rẻ đến Chợ Bến Thành')).toMatchObject({ route: '/transport', destination: 'Chợ Bến Thành' });
    expect(action('mở báo cáo')).toMatchObject({ route: '/reports' });
    expect(action('xem lịch sử giao dịch')).toMatchObject({ route: '/transactions' });
  });

  test('goal and daily limit', () => {
    expect(action('Đặt mục tiêu mua laptop 15 triệu trước tháng sau')).toMatchObject({ type: 'set_goal', targetVnd: 15_000_000 });
    expect(action('tăng mục tiêu lên 10 triệu')).toEqual({ type: 'set_goal', targetVnd: 10_000_000 });
    expect(action('doi muc tieu thanh 15 trieu')).toEqual({ type: 'set_goal', targetVnd: 15_000_000 });
    expect(action('đặt mục tiêu du lịch Hàn Quốc 20 triệu')).toMatchObject({ title: 'Du lịch Hàn Quốc', targetVnd: 20_000_000 });
    expect(action('đặt hạn mức 150k một ngày')).toEqual({ type: 'set_daily_limit', amountVnd: 150_000 });
    expect(action('mỗi ngày chỉ được tiêu 100k')).toEqual({ type: 'set_daily_limit', amountVnd: 100_000 });
    expect(action('bỏ hạn mức')).toEqual({ type: 'set_daily_limit', amountVnd: null });
  });

  test('records money in and out', () => {
    expect(action('ăn phở 45k')).toMatchObject({ type: 'record', kind: 'expense', amountVnd: 45_000, title: 'Ăn phở', date: TODAY });
    expect(action('mẹ cho 500k')).toMatchObject({ type: 'record', kind: 'income', amountVnd: 500_000 });
    expect(action('hôm qua đổ xăng 60k')).toMatchObject({ kind: 'expense', date: '2026-12-21', categoryId: 'transport' });
  });

  test.each([
    'Chi tiêu hôm nay', 'Còn bao nhiêu ngân sách?', 'Gợi ý tiết kiệm',
    'Tuần này mình tiêu nhiều nhất vào đâu?', 'mua áo 300k có nên không?', 'xin chào',
  ])('leaves "%s" to the assistant', (text) => expect(run(text)).toBeNull());
});

describe('habit analysis', () => {
  const history = Array.from({ length: 28 }, (_, index) => addDays(TODAY, -(index + 1))).flatMap((date) => [
    tx(date, 'Gửi xe', 2_000, { categoryId: 'transport' }),
    ...(weekdayOf(date) === 2 ? [tx(date, 'Cơm sườn', 35_000)] : []),
    ...(weekdayOf(date) === 4 ? [tx(date, 'Đi chơi', date < '2026-12-10' ? 40_000 : 150_000)] : []),
  ]);

  test('learns daily, weekly and unknown-price routines', () => {
    const { data, added } = analyzeHabits(EMPTY_PLANNER_DATA, history, TODAY, NOW);
    expect(added).toHaveLength(3);
    expect(data.habits.find((item) => item.title === 'Gửi xe')).toMatchObject({ amountVnd: 2_000, weekdays: [1, 2, 3, 4, 5, 6, 0] });
    expect(data.habits.find((item) => item.title === 'Cơm sườn')).toMatchObject({ amountVnd: 35_000, weekdays: [2], partOfDay: 'morning' });
    expect(data.habits.find((item) => item.title === 'Đi chơi')).toMatchObject({ amountVnd: null, weekdays: [4] });
  });

  test('ignores one-off spending and income, and does not relearn forgotten habits', () => {
    const oneOff = [tx('2026-12-15', 'Áo thun', 180_000), ...['2026-12-01', '2026-12-08', '2026-12-15'].map((date) => tx(date, 'Lương', 1_000_000, { kind: 'income' }))];
    // Only two Tuesdays apart with nothing between counts as a routine; a single purchase does not.
    expect(analyzeHabits(EMPTY_PLANNER_DATA, oneOff, TODAY, NOW).added).toEqual([]);
    const forgotten = analyzeHabits({ ...EMPTY_PLANNER_DATA, forgottenKeys: ['gui xe'] }, history, TODAY, NOW);
    expect(forgotten.added.map((item) => item.title)).not.toContain('Gửi xe');
  });

  test('pauses a learned habit that stopped, never one the student wrote', () => {
    const stopped: PlannerData = { ...EMPTY_PLANNER_DATA, habits: [habit({ source: 'learned' }), habit({ id: 'mine', title: 'Cà phê' })] };
    const { data, paused } = analyzeHabits(stopped, [], TODAY, NOW);
    expect(paused.map((item) => item.id)).toEqual(['h1']);
    expect(data.habits.map((item) => item.status)).toEqual(['paused', 'active']);
  });

  test('amount stays unknown when prices vary', () => {
    expect(resolveHabitAmount([35_000, 35_000, 40_000])).toBe(35_000);
    expect(resolveHabitAmount([30_000, 33_000, 35_000])).toBe(33_000);
    expect(resolveHabitAmount([40_000, 150_000])).toBeNull();
  });

  test('runs at most once an hour', () => {
    const now = Date.parse(NOW);
    expect(isAnalysisDue(null, now)).toBe(true);
    expect(isAnalysisDue(new Date(now - 59 * 60_000).toISOString(), now)).toBe(false);
    expect(isAnalysisDue(new Date(now - 60 * 60_000).toISOString(), now)).toBe(true);
    expect(isAnalysisDue(new Date(now + 60_000).toISOString(), now)).toBe(true);
  });
});

describe('suggestions and plans', () => {
  const plan: PlannedEntry = {
    id: 'p1', title: 'Xe bus', kind: 'expense', categoryId: 'transport', amountVnd: 6_000, startDate: '2026-12-21',
    endDate: '2027-01-10', weekdays: [1, 2, 3, 4, 5], source: 'chat', skippedDates: ['2026-12-23'], postedDates: ['2026-12-21'],
  };
  const context = { today: TODAY, transactions: [] as Transaction[], dailyBudgetVnd: 100_000, remainingTodayVnd: 60_000 };

  test('suggests today, warns a day ahead for weekly habits, prices unknown ones from the budget', () => {
    const data = { ...EMPTY_PLANNER_DATA, habits: [habit(), habit({ id: 'wed', title: 'Đi chơi', weekdays: [3], amountVnd: null })] };
    expect(buildSuggestions(data, context)).toMatchObject([
      { id: 'h1:2026-12-22', when: 'today', suggestedVnd: 2_000, needsAmount: false },
      { id: 'wed:2026-12-23', when: 'tomorrow', suggestedVnd: 50_000, needsAmount: true },
    ]);
    expect(suggestUnknownAmount(100_000, 30_000)).toBe(30_000);
    expect(suggestUnknownAmount(0, -5)).toBe(5_000);
  });

  test('hides what is recorded, answered, planned or paused', () => {
    const data = { ...EMPTY_PLANNER_DATA, habits: [habit()] };
    expect(buildSuggestions(data, { ...context, transactions: [tx(TODAY, 'gửi xe', 2_000)] })).toEqual([]);
    expect(buildSuggestions({ ...data, resolvedSuggestions: ['h1:2026-12-22'] }, context)).toEqual([]);
    expect(buildSuggestions({ ...data, plans: [{ ...plan, title: 'Gửi xe' }] }, context)).toEqual([]);
    expect(buildSuggestions({ ...data, habits: [habit({ status: 'paused' })] }, context)).toEqual([]);
  });

  test('lists due dates without weekends, skipped or posted days', () => {
    expect(occurrencesBetween([plan], '2026-12-21', '2026-12-28').map(({ date }) => date)).toEqual([
      '2026-12-22', '2026-12-24', '2026-12-25', '2026-12-28',
    ]);
    expect(countOccurrences(plan)).toBe(15);
    expect(countOccurrences({ ...plan, endDate: '2026-12-01' })).toBe(0);
  });
});

describe('daily total and range start', () => {
  const run = (text: string) => interpretCommand(text, { today: TODAY, habits: [] });

  it.each([
    ['Đổi mức chi mỗi ngày thành 150k', 150_000],
    ['Mỗi ngày chỉ tiêu 150k thôi', 150_000],
    ['giảm chi tiêu hằng ngày xuống 100k', 100_000],
  ])('reads "%s" as the daily limit', (text, amountVnd) => {
    expect(run(text)).toEqual({ type: 'action', action: { type: 'set_daily_limit', amountVnd } });
  });

  it('still treats a named daily purchase as a habit', () => {
    expect(run('mỗi ngày gửi xe 2k')).toMatchObject({ action: { type: 'add_habit', draft: { title: 'Gửi xe' } } });
  });

  it.each([
    ['từ mai mỗi ngày ăn sáng 20k trong 2 tuần', '2026-12-23', '2027-01-05'],
    ['từ hôm nay mỗi ngày ăn sáng 20k trong 2 tuần', '2026-12-22', '2027-01-04'],
  ])('starts "%s" on the named day', (text, startDate, endDate) => {
    expect(run(text)).toMatchObject({ action: { type: 'add_plan', draft: { title: 'Ăn sáng', startDate, endDate } } });
  });
});

describe('money in or out', () => {
  // The server reads the same cases (tests/test_chat_actions.py), so the two parsers cannot drift apart.
  const cases = JSON.parse(
    readFileSync(join(__dirname, '../../../services/carenta-api/tests/fixtures/money_direction.json'), 'utf8')
  ) as Record<'income' | 'expense', string[]>;
  test.each(Object.entries(cases).flatMap(([kind, texts]) => texts.map((text) => [text, kind])))('"%s" is %s', (text, kind) => {
    expect(interpretCommand(text, { today: TODAY, habits: [] })).toMatchObject({ action: { type: 'record', kind } });
  });
});

test('leaves long pasted text to the assistant instead of reading a payment into it', () => {
  const note = `Đơn mẫu là 135.000 ₫, gồm 2 món. ${'Xem lại từng món trước khi xác nhận. '.repeat(8)}`;
  expect(interpretCommand(note, { today: TODAY, habits: [] })).toBeNull();
  expect(interpretCommand('ăn phở 45k', { today: TODAY, habits: [] })).toMatchObject({ action: { type: 'record' } });
});
