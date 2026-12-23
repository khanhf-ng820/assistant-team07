import type { FixedItem, FixedItemDraft } from './fixedItems';
import { SALARY_TITLE } from './fixedItems';
import type { AmountMatch } from './vietnamese';

/** Changes to monthly pay and bills, the profile, and settings of the app, read on the device. */
export type SettingAction =
  | { readonly type: 'set_theme'; readonly mode: 'light' | 'dark' }
  | { readonly type: 'set_bubble'; readonly visible: boolean }
  | { readonly type: 'set_auto_save'; readonly enabled: boolean }
  | { readonly type: 'set_notifications'; readonly enabled: boolean }
  | { readonly type: 'set_reminder_time'; readonly hour: number; readonly minute: number }
  | { readonly type: 'answer_short_day'; readonly answer: 'save' | 'carry' }
  | { readonly type: 'set_balance_visible'; readonly visible: boolean }
  | { readonly type: 'set_profile'; readonly fullName?: string; readonly school?: string; readonly occupation?: string }
  /** `itemId` is set when an existing bill changes; there is only one monthly pay. */
  | { readonly type: 'set_fixed_item'; readonly draft: FixedItemDraft; readonly itemId?: string }
  | { readonly type: 'remove_fixed_item'; readonly itemId: string; readonly title: string };

export type SettingCommand = SettingAction | { readonly type: 'ask'; readonly question: string };

const has = (folded: string, words: string) => new RegExp(`(?<![a-z])(?:${words})(?![a-z])`).test(folded);
const ON = 'bat|mo|hien|hien lai|cho phep';
const OFF = 'tat|an|giau|bo|dong|ngung';

/** true or false when the sentence turns something on or off, null when it does neither. */
function readSwitch(folded: string): boolean | null {
  // "Tự động" without accents ends in the word for closing.
  const text = folded.replace(/tu dong/g, ' ');
  return has(text, OFF) ? false : has(text, ON) ? true : null;
}

/** "Ẩn bong bóng", "bật chế độ tối", "tắt tự động đút heo". */
export function readSetting(folded: string): SettingAction | null {
  const time = /(?<![a-z])(?:gio nhac|nhac buoi toi|nhac ghi(?: chi tieu)?)(?:.*?)(?<!\d)(\d{1,2})\s*(?:h|gio|:)\s*(\d{2})?(?!\d)/.exec(folded);
  if (time && Number(time[1]) < 24 && Number(time[2] ?? 0) < 60) {
    return { type: 'set_reminder_time', hour: Number(time[1]), minute: Number(time[2] ?? 0) };
  }
  if (has(folded, 'dut het|cat het') && has(folded, 'heo')) return { type: 'answer_short_day', answer: 'save' };
  if (has(folded, 'phan du|tien du') && has(folded, 'chi tieu|de chi|chuyen sang')) return { type: 'answer_short_day', answer: 'carry' };
  if (has(folded, 'che do|giao dien|nen|man hinh|theme')) {
    if (has(folded, 'toi|dark')) return { type: 'set_theme', mode: 'dark' };
    if (has(folded, 'sang|light')) return { type: 'set_theme', mode: 'light' };
  }
  const isOn = readSwitch(folded);
  if (isOn === null) return null;
  if (has(folded, 'bong bong|nut (?:tro ly|noi)|tro ly noi')) return { type: 'set_bubble', visible: isOn };
  if (has(folded, 'tu dong (?:dut heo|tiet kiem|cat tien)|tu dut heo')) return { type: 'set_auto_save', enabled: isOn };
  if (has(folded, 'so du') && !has(folded, 'xem')) return { type: 'set_balance_visible', visible: isOn };
  // "Mở thông báo" opens the inbox; turning notifications on or off needs the clearer word.
  if (has(folded, 'thong bao|nhac nho') && has(folded, 'bat|tat|ngung|cho phep')) return { type: 'set_notifications', enabled: isOn };
  return null;
}

/** "Đổi tên mục tiêu thành Mua xe". */
export function readGoalName(original: string): string | null {
  const name = /(?<!\p{L})(?:đổi|sửa|đặt|doi|sua|dat)(?: lại)? (?:tên|ten) (?:mục tiêu|muc tieu)(?: (?:tiết kiệm|tiet kiem))?(?: (?:thành|là|thanh|la))?\s+(.{2,60})$/iu.exec(original)?.[1];
  return name?.replace(/[.!\s]+$/, '').trim() || null;
}

const PROFILE_FIELDS = [
  { key: 'fullName', pattern: /(?<!\p{L})(?:đổi|sửa|đặt|cập nhật|doi|sua|dat|cap nhat)(?: lại)? (?:họ (?:và )?tên|họ tên|tên|ho (?:va )?ten|ten)(?: (?:của )?(?:mình|tôi|em|tui))?(?: (?:thành|là|thanh|la))?\s+(.{2,})$/iu },
  { key: 'school', pattern: /(?<!\p{L})(?:đổi|sửa|đặt|cập nhật|chuyển|doi|sua|dat|cap nhat|chuyen)(?: lại)? (?:trường|lớp|truong|lop)(?:,? (?:lớp|lop))?(?: học)?(?: (?:của )?(?:mình|tôi|em|tui))?(?: (?:thành|là|sang|thanh|la))?\s+(.{2,})$/iu },
  { key: 'occupation', pattern: /(?<!\p{L})(?:đổi|sửa|đặt|cập nhật|doi|sua|dat|cap nhat)(?: lại)? (?:công việc|nghề nghiệp|nghề|cong viec|nghe nghiep|nghe)(?: (?:của )?(?:mình|tôi|em|tui))?(?: (?:thành|là|thanh|la))?\s+(.{2,})$/iu },
] as const;

/** "Đổi tên thành Trần An", "đổi trường sang Đại học Bách khoa". Names of goals and habits are not the student's. */
export function readProfileChange(original: string, folded: string): SettingAction | null {
  if (has(folded, 'muc tieu|thoi quen|khoan|lich|heo')) return null;
  for (const { key, pattern } of PROFILE_FIELDS) {
    const value = pattern.exec(original)?.[1].replace(/[.!\s]+$/, '').trim().slice(0, 100);
    if (value && value.length >= 2) return { type: 'set_profile', [key]: value };
  }
  return null;
}

const SALARY = '(?:nhan |lanh |ngay |tien )*luong(?: thang| hang thang| co dinh)?|payday';
const PART_TIME = 'luong lam them|luong part ?time|luong thu ngan';
const MONTHLY = 'co dinh|hang thang|moi thang|thang nao cung';
const REMOVE = 'xoa|huy|bo|go';

function readMonthDay(folded: string): number | null {
  const match = /(?<![a-z])(?:ngay|mung|mong)\s+(\d{1,2})(?!\s*[/\d.,k])/.exec(folded);
  const day = match ? Number(match[1]) : 0;
  return day >= 1 && day <= 31 ? day : null;
}

export interface FixedSentence {
  readonly folded: string;
  readonly amount: AmountMatch | null;
  /** The name of the bill, without the amount and dates. */
  readonly title: string;
  readonly fixedItems: readonly FixedItem[];
  readonly mentioned: FixedItem | null;
}

/** "Đổi ngày nhận lương sang ngày 25", "tiền trọ cố định 1tr5 ngày 5 hằng tháng", "bỏ khoản cố định Internet". */
export function readFixedCommand({ folded, amount, title, fixedItems, mentioned }: FixedSentence): SettingCommand | null {
  const day = readMonthDay(folded);
  const salary = fixedItems.find(({ kind }) => kind === 'income');
  const isAboutPay = has(folded, SALARY) && !has(folded, PART_TIME) && (day !== null || has(folded, MONTHLY));
  if (isAboutPay && (day !== null || amount)) {
    const amountVnd = amount?.value ?? salary?.amountVnd;
    if (!amountVnd) return { type: 'ask', question: 'Lương mỗi tháng của bạn là bao nhiêu? Ví dụ: 5tr5.' };
    const monthDay = day ?? salary?.monthDay;
    if (!monthDay) return { type: 'ask', question: 'Bạn nhận lương vào ngày mấy hằng tháng? Ví dụ: ngày 25.' };
    return { type: 'set_fixed_item', draft: { title: salary?.title ?? SALARY_TITLE, kind: 'income', amountVnd, monthDay } };
  }
  const bill = mentioned?.kind === 'expense' ? mentioned : null;
  if (bill && has(folded, REMOVE) && !amount && day === null) return { type: 'remove_fixed_item', itemId: bill.id, title: bill.title };
  if (bill && (amount || day !== null) && has(folded, `doi|sua|chinh|tang|giam|thanh|sang|cap nhat|${MONTHLY}`)) {
    return {
      type: 'set_fixed_item', itemId: bill.id,
      draft: { title: bill.title, kind: 'expense', amountVnd: amount?.value ?? bill.amountVnd, monthDay: day ?? bill.monthDay, categoryId: bill.categoryId },
    };
  }
  if (!has(folded, MONTHLY) || has(folded, REMOVE) || !amount || !title) return null;
  if (day === null) return { type: 'ask', question: `“${title}” trừ vào ngày mấy hằng tháng? Ví dụ: ngày 5.` };
  return { type: 'set_fixed_item', draft: { title, kind: 'expense', amountVnd: amount.value, monthDay: day } };
}
