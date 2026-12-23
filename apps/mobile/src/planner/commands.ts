import { addDays } from '../savings/goal';
import type { CategoryId, TransactionKind } from '../types/transaction';
import { habitKey } from './engine';
import { ALL_WEEKDAYS, type Habit, type HabitDraft, type PlanDraft } from './types';
import {
  type AmountMatch,
  extractTitle,
  findAmount,
  findDateRange,
  findPartOfDay,
  findWeekdays,
  foldVietnamese,
  inferCategory,
  type Span,
} from './vietnamese';

export type AppRoute =
  | '/transport' | '/reports' | '/transactions' | '/calendar-detail' | '/habits' | '/plans'
  | '/savings' | '/profile' | '/auto-capture' | '/notifications' | '/capture/ocr'
  | '/capture/voice' | '/stats';

/** Words that ask for a goal change rather than name it, typed with or without accents ("Hàn Quốc" is not "hạn"). */
const GOAL_WORDS = /(?<![\p{L}\d])(?:mục tiêu|muc tieu|tiết kiệm|tiet kiem|để dành|de danh|tăng|tang|giảm|giam|đổi|doi|sửa|sua|thành|thanh(?! to[aá]n)|số tiền|so tien|hạn|han|trước|truoc)(?![\p{L}\d])/giu;

/** Something the assistant can do in the app. Everything except `navigate` needs a tap to apply. */
export type AppAction =
  | { readonly type: 'navigate'; readonly route: AppRoute; readonly label: string; readonly destination?: string }
  | { readonly type: 'set_goal'; readonly title?: string; readonly targetVnd?: number; readonly deadline?: string }
  | { readonly type: 'set_daily_limit'; readonly amountVnd: number | null }
  | { readonly type: 'add_plan'; readonly draft: PlanDraft }
  | { readonly type: 'add_habit'; readonly draft: HabitDraft }
  | { readonly type: 'update_habit'; readonly habitId: string; readonly draft: HabitDraft }
  | { readonly type: 'remove_habit'; readonly habitId: string; readonly title: string }
  | {
      readonly type: 'record';
      readonly kind: TransactionKind;
      readonly amountVnd: number;
      readonly title: string;
      readonly categoryId: CategoryId;
      readonly date: string;
    };

export type CommandResult =
  | { readonly type: 'action'; readonly action: AppAction }
  /** The request is clear but one detail is missing; `text` is completed by the next message. */
  | { readonly type: 'ask'; readonly question: string; readonly text: string };

export interface CommandContext {
  readonly today: string;
  readonly habits: readonly Habit[];
}

const has = (folded: string, words: string) => new RegExp(`(?<![a-z])(?:${words})(?![a-z])`).test(folded);

const QUESTION = 'bao nhieu|co nen|duoc khong|co the|tai sao|vi sao|the nao|lam sao|nhu nao|la gi|con lai|phan tich|so sanh|goi y|co dat khong|co on khong';
const OPEN = 'mo|vao|xem|chuyen sang|chuyen den|dua (?:minh|toi|em) (?:den|toi|qua)|di den|di toi|qua';
const INCOME = 'luong|thu nhap|hoc bong|nhan duoc|nhan tien|duoc cho|(?:bo|me|ba|ma|ong|chi|anh) (?:me )?(?:cho|gui)|tien thuong|duoc thuong|ban duoc|hoan tien|them tien|cong them|nap them|nap tien|tien vao|thu vao|thu duoc|tra no cho minh|li xi';

const SCREENS: readonly { readonly words: string; readonly route: AppRoute; readonly label: string }[] = [
  { words: 'thoi quen', route: '/habits', label: 'Thói quen' },
  { words: 'chi tieu tuong lai|chi tuong lai|lich chi|khoan sap toi|ke hoach chi', route: '/plans', label: 'Chi tiêu tương lai' },
  { words: 'bao cao', route: '/reports', label: 'Báo cáo' },
  { words: 'lich su(?: giao dich)?|giao dich', route: '/transactions', label: 'Lịch sử giao dịch' },
  { words: 'shopee|tu dong ghi', route: '/auto-capture', label: 'Tự động ghi đơn Shopee' },
  { words: 'heo dat|muc tieu|ong heo', route: '/savings', label: 'Tiết kiệm' },
  { words: 'hoa don|quet bill|quet hoa don', route: '/capture/ocr', label: 'Quét hóa đơn' },
  { words: 'giong noi|ghi am', route: '/capture/voice', label: 'Nhập bằng giọng nói' },
  { words: 'thong bao', route: '/notifications', label: 'Thông báo' },
  { words: 'ho so|tai khoan|dang xuat', route: '/profile', label: 'Hồ sơ' },
  { words: 'thong ke', route: '/stats', label: 'Thống kê' },
  { words: 'lich', route: '/calendar-detail', label: 'Lịch chi tiêu' },
];

const USUALLY = '(?:hay|thuong|thuong xuyen|luon) (?:an|uong|di|mua|gui|tra|choi|do|xem|goi|dat|nap|ton|mat|chi)';
const TRANSPORT =
  'xe (?:gia )?re|xe nao re|tim xe|dat xe|goi xe|bat xe|tim duong|chi duong|duong di|cach di|lo trinh|tuyen xe|tuyen bus|phuong tien|di lai (?:gia )?re|di (?:bang )?(?:xe )?gi';

function readDestination(original: string, folded: string): string | undefined {
  const match = /(?<![a-z])(?:di den|di toi|di ve|di ra|den|toi|ve|ra)\s+(?!nay|mai|qua|gio|dau)([a-z0-9][a-z0-9 ./]{1,60})/.exec(folded);
  if (!match) return undefined;
  const start = match.index + match[0].length - match[1].length;
  const text = original
    .slice(start, start + match[1].length)
    .replace(/\s+(?:giá rẻ|rẻ nhất|rẻ|bằng gì|bằng xe gì|thế nào|nhanh nhất|gia re|re nhat|nhé|nha|với|đi)\s*$/i, '')
    .trim();
  return text || undefined;
}

function findMentionedHabit(folded: string, habits: readonly Habit[]): Habit | null {
  const text = ` ${folded.replace(/[^a-z0-9]+/g, ' ')} `;
  const matches = habits.filter((habit) => text.includes(` ${habitKey(habit.title)} `));
  return matches.sort((a, b) => b.title.length - a.title.length)[0] ?? null;
}

interface Details {
  readonly amount: AmountMatch | null;
  readonly weekdays: ReturnType<typeof findWeekdays>;
  readonly range: ReturnType<typeof findDateRange>;
  readonly partOfDay: ReturnType<typeof findPartOfDay>;
  readonly title: string;
}

function readDetails(original: string, folded: string, today: string): Details {
  const amount = findAmount(folded);
  const weekdays = findWeekdays(original, folded);
  const range = findDateRange(folded, today, weekdays.weekdays);
  const partOfDay = findPartOfDay(folded);
  const spans: Span[] = [
    ...(amount ? [amount] : []),
    ...weekdays.spans,
    ...(range?.spans ?? []),
    ...(partOfDay ? [partOfDay] : []),
  ];
  return { amount, weekdays, range, partOfDay, title: extractTitle(original, spans) };
}

function habitDraft(details: Details): HabitDraft {
  return {
    title: details.title,
    categoryId: inferCategory(details.title),
    amountVnd: details.amount?.value ?? null,
    weekdays: details.weekdays.weekdays.length > 0 ? details.weekdays.weekdays : ALL_WEEKDAYS,
    partOfDay: details.partOfDay?.value ?? null,
  };
}

const act = (action: AppAction): CommandResult => ({ type: 'action', action });

/**
 * Turns a Vietnamese sentence into one app action, or null when it is a question or small talk for
 * the assistant to answer. Runs on the device, so it also works without a network or API key.
 */
export function interpretCommand(input: string, context: CommandContext): CommandResult | null {
  const original = input.normalize('NFC').trim();
  const folded = foldVietnamese(original);
  if (!folded) return null;
  const details = readDetails(original, folded, context.today);
  const { amount, weekdays, range, title } = details;
  const isQuestion = original.includes('?') || has(folded, QUESTION);

  // Habits the student names: forget or change.
  const mentioned = findMentionedHabit(folded, context.habits);
  const mentionsHabits = has(folded, 'thoi quen');
  const stops =
    has(folded, 'xoa|quen di|ngung|dung nhac') ||
    /(?<![a-z])khong (?:con )?.*(?<![a-z])nua(?![a-z])/.test(folded) ||
    has(folded, 'khong con') ||
    (mentionsHabits && has(folded, 'bo'));
  if (stops && !isQuestion) {
    if (mentioned) return act({ type: 'remove_habit', habitId: mentioned.id, title: mentioned.title });
    if (mentionsHabits) return act({ type: 'navigate', route: '/habits', label: 'Thói quen' });
  }
  if (mentioned && !isQuestion && has(folded, 'sua|doi|cap nhat|tang|giam|thanh|chinh') && (amount || weekdays.weekdays.length > 0)) {
    return act({
      type: 'update_habit',
      habitId: mentioned.id,
      draft: {
        title: mentioned.title,
        categoryId: mentioned.categoryId,
        amountVnd: amount?.value ?? mentioned.amountVnd,
        weekdays: weekdays.weekdays.length > 0 ? weekdays.weekdays : mentioned.weekdays,
        partOfDay: details.partOfDay?.value ?? mentioned.partOfDay,
      },
    });
  }

  // Daily spending target.
  const perDay = has(folded, 'moi ngay|hang ngay|mot ngay|1 ngay|ngay') || folded.includes('/ngay');
  // "Mỗi ngày tiêu 150k thôi" names no purchase, so it is about the day's total, not a routine.
  const isDailyTotal =
    amount !== null && weekdays.recurring && weekdays.weekdays.length === 7 && !range && !mentionsHabits && !has(folded, INCOME) &&
    (!title || (has(folded, 'chi tieu') && has(folded, 'giam|tang|ha|nang|doi|chinh|dat|xuong|len|con')));
  const isLimit =
    isDailyTotal ||
    has(folded, 'han muc|gioi han|muc tieu chi tieu|muc chi|ngan sach ngay|chi tieu toi da|tieu toi da') ||
    (perDay && has(folded, 'chi duoc (?:chi|tieu)|(?:chi|tieu|xai)(?: tieu)? (?:toi da|khong qua|duoi)|khong (?:chi|tieu|xai) qua'));
  if (isLimit && !isQuestion) {
    if (has(folded, 'bo|xoa|huy|tat') && !amount) return act({ type: 'set_daily_limit', amountVnd: null });
    if (amount) return act({ type: 'set_daily_limit', amountVnd: amount.value });
    if (!has(folded, OPEN)) {
      return { type: 'ask', question: 'Bạn muốn chi tối đa bao nhiêu mỗi ngày? Ví dụ: 150k.', text: original };
    }
  }

  // Savings goal.
  const mentionsGoal = has(folded, 'muc tieu') || (has(folded, 'tiet kiem|de danh') && has(folded, 'de mua|cho den|truoc'));
  if (mentionsGoal && !isQuestion && !isLimit) {
    const deadline = range && range.endDate > context.today ? range.endDate : undefined;
    if (amount || deadline) {
      const goalTitle = extractTitle(
        original.normalize('NFC').replace(GOAL_WORDS, (word) => ' '.repeat(word.length)),
        [...(amount ? [amount] : []), ...(range?.spans ?? [])]
      ).replace(/^(?:mua|cho|là)\s+/i, (word) => (/^mua/i.test(word) ? 'Mua ' : ''));
      return act({
        type: 'set_goal',
        ...(goalTitle.length >= 3 ? { title: goalTitle } : {}),
        ...(amount ? { targetVnd: amount.value } : {}),
        ...(deadline ? { deadline } : {}),
      });
    }
  }

  // Opening a feature.
  if (!amount && has(folded, TRANSPORT)) {
    return act({
      type: 'navigate',
      route: '/transport',
      label: 'Tìm đường tiết kiệm',
      destination: readDestination(original, folded),
    });
  }
  if (!amount && (has(folded, OPEN) || folded.split(/\s+/).length <= 3) && !has(folded, 'bao nhieu|goi y|tai sao')) {
    const screen = SCREENS.find(({ words }) => has(folded, words));
    if (screen) return act({ type: 'navigate', route: screen.route, label: screen.label });
  }
  if (isQuestion) return null;

  // Money going in or out.
  const isIncome = has(folded, INCOME);
  // "Sáng thứ 3 hay ăn cơm sườn" describes a routine; "thứ 3 tới" or a date range is still a plan.
  const isRoutine =
    weekdays.weekdays.length > 0 && !range?.isRange && has(folded, USUALLY) && !/(?<!\p{L})(?:tới|sau|này)(?!\p{L})/iu.test(original);
  const isFuture = !isRoutine && range !== null && (range.isRange || range.startDate > context.today);
  if (amount) {
    if (isFuture && range) {
      if (mentionsHabits) return act({ type: 'add_habit', draft: { ...habitDraft(details), title: title || 'Khoản chi' } });
      return act({
        type: 'add_plan',
        draft: {
          title: title || (isIncome ? 'Khoản thu' : 'Khoản chi'),
          kind: isIncome ? 'income' : 'expense',
          categoryId: isIncome ? 'other' : inferCategory(title),
          amountVnd: amount.value,
          startDate: range.startDate,
          endDate: range.endDate,
          weekdays: weekdays.weekdays.length > 0 ? weekdays.weekdays : ALL_WEEKDAYS,
        },
      });
    }
    if ((weekdays.recurring || isRoutine || mentionsHabits) && !isIncome) {
      return act({ type: 'add_habit', draft: { ...habitDraft(details), title: title || 'Khoản chi' } });
    }
    return act({
      type: 'record',
      kind: isIncome ? 'income' : 'expense',
      amountVnd: amount.value,
      title: title || (isIncome ? 'Khoản thu' : 'Khoản chi'),
      categoryId: isIncome ? 'other' : inferCategory(title),
      date: range && range.startDate < context.today && range.startDate >= addDays(context.today, -31) ? range.startDate : context.today,
    });
  }
  if (range?.isRange && title && has(folded, 'chi|tra|ton|mat|tien|di|mua|an|gui|dat|ghi')) {
    return { type: 'ask', question: `Mỗi lần “${title}” hết bao nhiêu tiền?`, text: original };
  }
  if ((weekdays.recurring || isRoutine || (mentionsHabits && has(folded, 'them|tao|ghi|nho|co'))) && title && weekdays.weekdays.length > 0) {
    return act({ type: 'add_habit', draft: habitDraft(details) });
  }
  if (mentionsHabits && has(folded, 'them|tao|ghi|nho')) {
    return { type: 'ask', question: 'Bạn hay làm việc này vào ngày nào và hết bao nhiêu? Ví dụ: ăn cơm sườn sáng thứ 3, 35k.', text: original };
  }
  return null;
}
