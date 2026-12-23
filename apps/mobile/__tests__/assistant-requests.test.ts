import { type AppAction, interpretRequest } from '../src/planner/commands';
import type { Habit, PlannedEntry } from '../src/planner/types';

const TODAY = '2026-12-22'; // Thứ ba
const ALL = [1, 2, 3, 4, 5, 6, 0] as const;
const habit: Habit = {
  id: 'h1', title: 'Trà sữa', categoryId: 'food', amountVnd: 35_000, weekdays: [1, 3], partOfDay: null, source: 'user',
  status: 'active', updatedAt: '2026-12-01T00:00:00.000Z',
};
const plan: PlannedEntry = {
  id: 'p1', title: 'Xe bus', kind: 'expense', categoryId: 'transport', amountVnd: 6_000, startDate: '2026-12-10',
  endDate: '2027-01-10', weekdays: ALL, source: 'user', skippedDates: [], postedDates: [],
};
const entries = [
  { id: 't2', title: 'Phở', amountVnd: 45_000, date: TODAY },
  { id: 't1', title: 'Cà phê', amountVnd: 25_000, date: '2026-12-21' },
];
const read = (text: string) => interpretRequest(text, { today: TODAY, habits: [habit], plans: [plan], entries });
const actions = (text: string): readonly AppAction[] => {
  const result = read(text);
  return result?.type === 'actions' ? result.actions : [];
};

describe('savings', () => {
  it.each([
    ['thêm 50k vào heo', 50_000],
    ['đút heo 100k', 100_000],
    ['cho heo ăn 20k', 20_000],
    ['bỏ thêm 200 nghìn vào tiết kiệm', 200_000],
    ['nạp 1 triệu vào quỹ tiết kiệm', 1_000_000],
    ['hôm nay để dành 30k', 30_000],
    ['tiết kiệm thêm 70k', 70_000],
    ['chuyển 150k vào mục tiêu', 150_000],
    ['them 50k vao heo', 50_000],
  ])('"%s" puts money in', (text, amountVnd) => {
    expect(actions(text)).toEqual([{ type: 'save_money', amountVnd }]);
  });

  it.each([
    ['rút 200k tiền tiết kiệm để đóng học phí', 200_000, 'Đóng học phí'],
    ['rút heo 500k vì xe hỏng', 500_000, 'Xe hỏng'],
    ['lấy tiền tiết kiệm 100k, lý do: khám bệnh', 100_000, 'Khám bệnh'],
    ['rút 1 triệu tiết kiệm', 1_000_000, undefined],
    ['rút 300k tiền để dành', 300_000, undefined],
    ['rut 200k tiet kiem', 200_000, undefined],
  ])('"%s" takes money out with the reason it names', (text, amountVnd, reason) => {
    expect(actions(text)).toEqual([{ type: 'withdraw_savings', amountVnd, ...(reason ? { reason } : {}) }]);
  });

  it('asks for a missing amount and leaves goals, bank cash and routines alone', () => {
    expect(read('rút tiền tiết kiệm')).toMatchObject({ type: 'ask' });
    expect(read('thêm tiền vào heo')).toMatchObject({ type: 'ask' });
    expect(actions('tiết kiệm 5 triệu để mua laptop trước 30/6')[0]).toMatchObject({ type: 'set_goal', targetVnd: 5_000_000 });
    expect(actions('đổi mục tiêu thành 20 triệu')[0]).toMatchObject({ type: 'set_goal', targetVnd: 20_000_000 });
    expect(actions('rút 500k ở atm').some(({ type }) => type === 'withdraw_savings')).toBe(false);
    expect(actions('mỗi ngày để dành 50k').some(({ type }) => type === 'save_money')).toBe(false);
    expect(read('mình nên tiết kiệm bao nhiêu?')).toBeNull();
  });
});

describe('the limit of one day', () => {
  it.each([
    ['hôm nay chỉ tiêu 100k', TODAY, 100_000],
    ['hôm nay cho mình xài 300k', TODAY, 300_000],
    ['đặt hạn mức riêng hôm nay 250k', TODAY, 250_000],
    ['hôm nay chi tối đa 80k', TODAY, 80_000],
    ['ngày mai được tiêu 500k', '2026-12-23', 500_000],
    ['thứ 7 này cho phép tiêu 400k', '2026-12-26', 400_000],
    ['bỏ hạn mức hôm nay', TODAY, null],
  ])('"%s"', (text, date, amountVnd) => {
    expect(actions(text)).toEqual([{ type: 'set_day_limit', date, amountVnd }]);
  });

  it('is not confused with spending or with the limit of every day', () => {
    expect(actions('hôm nay ăn phở 45k')[0]).toMatchObject({ type: 'record', amountVnd: 45_000 });
    expect(actions('hôm nay chi 50k tiền xăng')[0]).toMatchObject({ type: 'record', amountVnd: 50_000 });
    expect(actions('mỗi ngày chỉ được chi 150k')).toEqual([{ type: 'set_daily_limit', amountVnd: 150_000 }]);
    expect(actions('đặt hạn mức 120k mỗi ngày')).toEqual([{ type: 'set_daily_limit', amountVnd: 120_000 }]);
  });
});

describe('changing what is already there', () => {
  it('changes and removes planned entries by name', () => {
    expect(actions('sửa lịch xe bus thành 7k')[0]).toMatchObject({
      type: 'update_plan', planId: 'p1', draft: { amountVnd: 7_000, startDate: '2026-12-10', endDate: '2027-01-10' },
    });
    expect(actions('kéo dài lịch xe bus đến 30/1')[0]).toMatchObject({ type: 'update_plan', draft: { amountVnd: 6_000, endDate: '2027-01-30' } });
    expect(actions('hủy lịch xe bus')).toEqual([{ type: 'remove_plan', planId: 'p1', title: 'Xe bus' }]);
  });

  it('changes and removes habits by name', () => {
    expect(actions('giảm trà sữa xuống 25k')[0]).toMatchObject({ type: 'update_habit', habitId: 'h1', draft: { amountVnd: 25_000 } });
    expect(actions('đổi thói quen trà sữa sang thứ 6')[0]).toMatchObject({ type: 'update_habit', draft: { weekdays: [5] } });
    expect(actions('bỏ thói quen trà sữa')).toEqual([{ type: 'remove_habit', habitId: 'h1', title: 'Trà sữa' }]);
  });

  it('removes the entry that was meant, never another one', () => {
    expect(actions('xóa khoản vừa ghi')).toEqual([{ type: 'remove_entry', entry: entries[0] }]);
    expect(actions('xóa khoản cà phê hôm qua')).toEqual([{ type: 'remove_entry', entry: entries[1] }]);
    expect(actions('xóa khoản cà phê hôm nay').some(({ type }) => type === 'remove_entry')).toBe(false);
    expect(actions('xóa khoản bún bò').some(({ type }) => type === 'remove_entry')).toBe(false);
  });

  it('changes the theme and the bubble', () => {
    expect(actions('bật chế độ tối')).toEqual([{ type: 'set_theme', mode: 'dark' }]);
    expect(actions('chuyển sang giao diện sáng')).toEqual([{ type: 'set_theme', mode: 'light' }]);
    expect(actions('ẩn bong bóng')).toEqual([{ type: 'set_bubble', visible: false }]);
    expect(actions('hiện lại bong bóng trợ lý')).toEqual([{ type: 'set_bubble', visible: true }]);
  });
});

describe('requests with several steps', () => {
  it('splits complete commands', () => {
    expect(actions('thêm 50k vào heo rồi hôm nay chỉ tiêu 100k').map(({ type }) => type)).toEqual(['save_money', 'set_day_limit']);
    expect(actions('ăn phở 45k, uống cà phê 25k và gửi xe 5k').map((action) => action.type === 'record' && action.amountVnd)).toEqual([45_000, 25_000, 5_000]);
    expect(actions('bỏ thói quen trà sữa và mỗi ngày chỉ được chi 120k').map(({ type }) => type)).toEqual(['remove_habit', 'set_daily_limit']);
  });

  it('keeps one purchase together', () => {
    expect(actions('mua bánh mì và sữa 30k')).toHaveLength(1);
    expect(actions('rút 200k tiết kiệm để đóng học phí và mua sách')).toEqual([
      { type: 'withdraw_savings', amountVnd: 200_000, reason: 'Đóng học phí và mua sách' },
    ]);
  });

  it('recognises a request for a plan', () => {
    for (const text of ['Lập kế hoạch giúp mình', 'lên kế hoạch tiết kiệm tuần này', 'làm sao để tiết kiệm hơn', 'Gợi ý tiết kiệm', 'len ke hoach chi tieu cho minh']) {
      expect(read(text)).toEqual({ type: 'plan' });
    }
    expect(actions('lên kế hoạch đi Đà Lạt 25/12 hết 2 triệu')[0]).toMatchObject({ type: 'add_plan' });
  });
});
