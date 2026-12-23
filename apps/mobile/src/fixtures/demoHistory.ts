import { addDays } from '../savings/goal';
import type { CategoryId, Transaction } from '../types/transaction';

/**
 * Four weeks of believable spending that ends yesterday, for trying the app without a server.
 * It contains a daily routine (gửi xe), weekly ones (cơm sườn, trà sữa) and a Thursday outing whose
 * price changes, so habit analysis has something real to learn from.
 */
export function buildDemoTransactions(today: string): Transaction[] {
  const result: Transaction[] = [];
  const add = (
    date: string, note: string, amount: number, categoryId: CategoryId, time: string, kind: 'expense' | 'income' = 'expense'
  ) =>
    result.push({
      id: `demo-${date}-${result.length}`, note, amount, categoryId, date, time, kind,
      createdAt: new Date(`${date}T${time}:00+07:00`).toISOString(),
    });
  const outings = [45_000, 120_000, 60_000, 95_000];
  const lunches = ['Cơm trưa căn tin', 'Bún bò', 'Phở', 'Cơm tấm', 'Bánh mì', 'Mì xào'];
  for (let back = 28; back >= 1; back -= 1) {
    const date = addDays(today, -back);
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    add(date, 'Gửi xe', 2_000, 'transport', '07:10');
    if (weekday === 2) add(date, 'Cơm sườn', 35_000, 'food', '07:30');
    else add(date, lunches[(back * 5) % lunches.length], 25_000 + ((back * 7) % 4) * 5_000, 'food', '12:10');
    if (weekday === 4) add(date, 'Đi chơi', outings[Math.floor((back - 1) / 7) % 4], 'entertainment', '09:00');
    if (weekday === 5) add(date, 'Trà sữa', 45_000, 'food', '16:30');
    if (back === 23) add(date, 'Đổ xăng', 70_000, 'transport', '17:40');
    if (back === 17) add(date, 'Giáo trình', 128_000, 'education', '15:00');
    if (back === 12) add(date, 'Lương làm thêm', 1_800_000, 'other', '18:00', 'income');
    if (back === 9) add(date, 'Áo khoác', 249_000, 'shopping', '19:20');
    if (back === 4) add(date, 'Tiền điện thoại', 90_000, 'bills', '20:00');
  }
  return result.reverse();
}
