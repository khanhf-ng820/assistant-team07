import type { ChatAction } from '../src/api/contracts';
import { describeAction, fromChatAction } from '../src/planner/appActions';
import { interpretRequest } from '../src/planner/commands';
import { newFixedItem, SALARY_ID } from '../src/planner/fixedItems';
import { ALL_WEEKDAYS, type Habit, type PlannedEntry } from '../src/planner/types';

const TODAY = '2026-12-22'; // Thứ ba
const salary = newFixedItem(SALARY_ID, { title: 'Lương tháng', kind: 'income', amountVnd: 6_000_000, monthDay: 1 }, '2026-12-01');
const rent = { ...newFixedItem('f1', { title: 'Tiền trọ', kind: 'expense', amountVnd: 1_500_000, monthDay: 5 }, '2026-12-01'), postedDates: ['2026-12-05'] };
const bus: PlannedEntry = {
  id: 'p1', title: 'Đi xe bus', kind: 'expense', categoryId: 'transport', amountVnd: 6_000, startDate: '2026-12-20', endDate: '2026-12-31',
  weekdays: ALL_WEEKDAYS, source: 'user', skippedDates: [], postedDates: [],
};
const tea: Habit = {
  id: 'h1', title: 'Trà sữa', categoryId: 'food', amountVnd: 35_000, weekdays: [1], partOfDay: null, source: 'user', status: 'active',
  updatedAt: '2026-12-01T00:00:00.000Z',
};
const context = { today: TODAY, habits: [tea], plans: [bus], fixedItems: [salary, rent], entries: [] };
const read = (text: string, extra: object = {}) => {
  const result = interpretRequest(text, { ...context, ...extra });
  return result?.type === 'actions' ? result.actions : result;
};

describe('monthly pay and bills in a sentence', () => {
  it.each([
    ['đổi ngày nhận lương sang ngày 25', 6_000_000, 25],
    ['lương tháng 7 triệu ngày 10', 7_000_000, 10],
    ['mình nhận lương ngày 28 hằng tháng', 6_000_000, 28],
  ])('%s', (text, amountVnd, monthDay) => {
    expect(read(text)).toEqual([{ type: 'set_fixed_item', draft: { title: 'Lương tháng', kind: 'income', amountVnd, monthDay } }]);
  });

  it('changes, adds and removes a bill', () => {
    expect(read('đổi tiền trọ sang ngày 10')).toEqual([
      { type: 'set_fixed_item', itemId: 'f1', draft: expect.objectContaining({ title: 'Tiền trọ', amountVnd: 1_500_000, monthDay: 10 }) },
    ]);
    expect(read('Internet cố định 200k ngày 15 hằng tháng')).toEqual([
      { type: 'set_fixed_item', draft: expect.objectContaining({ kind: 'expense', amountVnd: 200_000, monthDay: 15 }) },
    ]);
    expect(read('bỏ tiền trọ')).toEqual([{ type: 'remove_fixed_item', itemId: 'f1', title: 'Tiền trọ' }]);
  });

  it('asks for what is missing instead of guessing', () => {
    expect(read('ngày nhận lương là ngày 25', { fixedItems: [] })).toMatchObject({ type: 'ask', question: expect.stringContaining('Lương mỗi tháng') });
    expect(read('Internet 200k mỗi tháng')).toMatchObject({ type: 'ask', question: expect.stringContaining('ngày mấy') });
  });

  it('leaves other money sentences alone', () => {
    expect(read('nhận lương làm thêm 500k')).toMatchObject([{ type: 'record', kind: 'income', amountVnd: 500_000 }]);
    expect(read('trả tiền trọ 1tr5')).toMatchObject([{ type: 'record', kind: 'expense', amountVnd: 1_500_000 }]);
    expect(read('ngày 25 tháng 12 đi chơi 200k')).toMatchObject([{ type: 'add_plan' }]);
  });
});

describe('profile and settings in a sentence', () => {
  it.each([
    ['đổi tên thành Trần Minh An', { type: 'set_profile', fullName: 'Trần Minh An' }],
    ['sửa họ tên của mình là Lê Bình.', { type: 'set_profile', fullName: 'Lê Bình' }],
    ['đổi trường sang Đại học Bách khoa', { type: 'set_profile', school: 'Đại học Bách khoa' }],
    ['đổi công việc thành Gia sư', { type: 'set_profile', occupation: 'Gia sư' }],
    ['bật tự động đút heo', { type: 'set_auto_save', enabled: true }],
    ['tắt thông báo', { type: 'set_notifications', enabled: false }],
    ['ẩn số dư', { type: 'set_balance_visible', visible: false }],
    ['tắt tự động đút heo', { type: 'set_auto_save', enabled: false }],
    ['đổi giờ nhắc buổi tối thành 21h30', { type: 'set_reminder_time', hour: 21, minute: 30 }],
    ['đút hết phần dư vào heo', { type: 'answer_short_day', answer: 'save' }],
    ['chuyển phần dư sang chi tiêu', { type: 'answer_short_day', answer: 'carry' }],
    ['tạm dừng thói quen trà sữa', { type: 'set_habit_active', habitId: 'h1', title: 'Trà sữa', active: false }],
    ['mai bỏ đi xe bus', { type: 'skip_plan_day', planId: 'p1', title: 'Đi xe bus', date: '2026-12-23' }],
  ])('%s', (text, action) => {
    expect(read(text)).toEqual([action]);
  });

  it('does not take the name of a goal or a screen for a setting', () => {
    expect(read('đổi tên mục tiêu thành Mua xe')).toEqual([{ type: 'set_goal', title: 'Mua xe' }]);
    expect(read('mở thông báo')).toMatchObject([{ type: 'navigate', route: '/notifications' }]);
    expect(read('tên mình là gì?')).toBeNull();
  });
});

describe('proposals from Gemini', () => {
  const from = (action: ChatAction) => fromChatAction(action, context);
  it('are checked again on the phone', () => {
    expect(from({ type: 'set_theme', theme: 'dark' })).toEqual({ type: 'set_theme', mode: 'dark' });
    expect(from({ type: 'set_theme' })).toBeNull();
    expect(from({ type: 'set_auto_save', enabled: false })).toEqual({ type: 'set_auto_save', enabled: false });
    expect(from({ type: 'set_auto_save' })).toBeNull();
    expect(from({ type: 'set_profile', full_name: ' Trần An ', school: ' ' })).toEqual({ type: 'set_profile', fullName: 'Trần An' });
    expect(from({ type: 'set_profile' })).toBeNull();
    expect(from({ type: 'set_reminder_time', time: '21:30' })).toEqual({ type: 'set_reminder_time', hour: 21, minute: 30 });
    expect(from({ type: 'set_reminder_time', time: '25:00' })).toBeNull();
    expect(from({ type: 'set_habit_active', title: 'trà sữa', enabled: false })).toMatchObject({ habitId: 'h1', active: false });
    expect(from({ type: 'set_fixed_item', kind: 'income', day: 25 })).toMatchObject({ draft: { kind: 'income', amountVnd: 6_000_000, monthDay: 25 } });
    expect(from({ type: 'set_fixed_item', kind: 'expense', title: 'tiền trọ', amount: 1_600_000 })).toMatchObject({ itemId: 'f1', draft: { amountVnd: 1_600_000, monthDay: 5 } });
    expect(from({ type: 'set_fixed_item', kind: 'expense', title: 'Internet', amount: 200_000 })).toBeNull();
    expect(from({ type: 'remove_fixed_item', title: 'Tiền trọ' })).toEqual({ type: 'remove_fixed_item', itemId: 'f1', title: 'Tiền trọ' });
    expect(from({ type: 'remove_fixed_item', title: 'Lương tháng' })).toBeNull();
    expect(from({ type: 'skip_plan_day', title: 'Đi xe bus', start_date: '2026-12-24' })).toMatchObject({ planId: 'p1', date: '2026-12-24' });
    expect(from({ type: 'skip_plan_day', title: 'Đi xe bus', start_date: '2027-01-24' })).toBeNull();
  });
});

it('tells before confirming that a bill paid this month moves to the next one', () => {
  const summary = describeAction(
    { type: 'set_fixed_item', itemId: 'f1', draft: { title: 'Tiền trọ', kind: 'expense', amountVnd: 1_500_000, monthDay: 28 } },
    { ...context, goal: null, dailyLimitVnd: null, calculatedDailyVnd: null, payday: 1 }
  );
  expect(summary.rows).toContainEqual({ label: 'Ngày trừ', value: 'Ngày 5 → Ngày 28' });
  expect(summary.rows).toContainEqual({ label: 'Kết quả', value: 'Tháng này đã trả, tính từ tháng sau' });
});
