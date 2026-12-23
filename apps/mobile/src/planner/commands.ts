import { addDays } from '../savings/goal';
import type { CategoryId, TransactionKind } from '../types/transaction';
import { habitKey, isPlannedOn } from './engine';
import type { FixedItem } from './fixedItems';
import { type MoneyAction, readMoneyCommand } from './moneyCommands';
import { type AppRoute, type NavigateAction, openScreen } from './routes';
import { readFixedCommand, readGoalName, readProfileChange, readSetting, type SettingAction } from './settingCommands';
import { ALL_WEEKDAYS, type Habit, type HabitDraft, type PlanDraft, type PlannedEntry } from './types';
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

/** Words that ask for a goal change rather than name it, typed with or without accents ("Hàn Quốc" is not "hạn"). */
const GOAL_WORDS = /(?<![\p{L}\d])(?:mục tiêu|muc tieu|tiết kiệm|tiet kiem|để dành|de danh|tăng|tang|giảm|giam|đổi|doi|sửa|sua|thành|thanh(?! to[aá]n)|số tiền|so tien|hạn|han|trước|truoc)(?![\p{L}\d])/giu;

/** Something the assistant can do in the app. Everything except opening a screen needs a tap to apply. */
export type AppAction =
  | NavigateAction
  | MoneyAction
  | SettingAction
  | { readonly type: 'set_habit_active'; readonly habitId: string; readonly title: string; readonly active: boolean }
  | { readonly type: 'skip_plan_day'; readonly planId: string; readonly title: string; readonly date: string }
  | { readonly type: 'update_plan'; readonly planId: string; readonly draft: PlanDraft }
  | { readonly type: 'remove_plan'; readonly planId: string; readonly title: string }
  | { readonly type: 'remove_entry'; readonly entry: RecordedEntry }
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

/** One entry of the ledger that the student can ask to delete. */
export interface RecordedEntry {
  readonly id: string;
  readonly title: string;
  readonly amountVnd: number;
  readonly date: string;
}

export type CommandResult =
  | { readonly type: 'action'; readonly action: AppAction }
  /** The request is clear but one detail is missing; `text` is completed by the next message. */
  | { readonly type: 'ask'; readonly question: string; readonly text: string };

export interface CommandContext {
  readonly today: string;
  readonly habits: readonly Habit[];
  readonly plans?: readonly PlannedEntry[];
  readonly fixedItems?: readonly FixedItem[];
  /** Newest first. */
  readonly entries?: readonly RecordedEntry[];
}

/** A command is a sentence. Longer text, such as a pasted note, is for the assistant to read, not to act on. */
const MAX_COMMAND_LENGTH = 200;

const has = (folded: string, words: string) => new RegExp(`(?<![a-z])(?:${words})(?![a-z])`).test(folded);

const QUESTION = 'bao nhieu|co nen|duoc khong|co the|tai sao|vi sao|the nao|lam sao|nhu nao|la gi|con lai|phan tich|so sanh|goi y|co dat khong|co on khong';
const OPEN = 'mo|vao|xem|chuyen sang|chuyen den|dua (?:minh|toi|em) (?:den|toi|qua)|di den|di toi|qua';
const INCOME = 'luong|thu nhap|hoc bong|nhan duoc|nhan tien|duoc cho|(?:bo|me|ba|ma|ong|chi|anh) (?:me )?(?:cho|gui)|tien thuong|duoc thuong|ban duoc|hoan tien|them tien|cong them|nap them|nap tien|tien vao|thu vao|thu duoc|tra no cho minh|li xi(?! cho)';

const SCREENS: readonly { readonly words: string; readonly route: AppRoute }[] = [
  { words: 'thoi quen', route: '/habits' },
  { words: 'chi tieu tuong lai|chi tuong lai|lich chi|khoan sap toi|ke hoach chi', route: '/plans' },
  { words: 'bao cao', route: '/reports' },
  { words: 'lich su(?: giao dich)?|giao dich', route: '/transactions' },
  { words: 'shopee|tu dong ghi', route: '/auto-capture' },
  { words: 'heo dat|muc tieu|ong heo', route: '/savings' },
  { words: 'hoa don|quet bill|quet hoa don', route: '/capture/ocr' },
  { words: 'giong noi|ghi am', route: '/capture/voice' },
  { words: 'thong bao', route: '/notifications' },
  { words: 'ho so|tai khoan|dang xuat', route: '/profile' },
  { words: 'thong ke', route: '/stats' },
  { words: 'lich', route: '/calendar-detail' },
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

/** The item whose whole name is in the sentence; the longest name wins. */
function findMentioned<T extends { readonly title: string }>(folded: string, items: readonly T[]): T | null {
  const text = ` ${folded.replace(/[^a-z0-9]+/g, ' ')} `;
  const matches = items.filter((item) => habitKey(item.title) && text.includes(` ${habitKey(item.title)} `));
  return matches.sort((a, b) => b.title.length - a.title.length)[0] ?? null;
}

const REMOVE = 'xoa|huy|bo|go';
const CHANGE = 'sua|doi|cap nhat|tang|giam|thanh|chinh|keo dai|rut ngan|gia han';

/** "Xóa khoản vừa ghi", "xóa khoản phở hôm nay": a mistake in the ledger. */
function findEntryToRemove(folded: string, context: CommandContext, date: string | null): RecordedEntry | null {
  const entries = (context.entries ?? []).filter((entry) => date === null || entry.date === date);
  if (has(folded, 'vua (?:ghi|nhap|them|roi|xong)|moi (?:ghi|nhap|them)|cuoi cung|gan nhat|moi nhat')) return entries[0] ?? null;
  return findMentioned(folded, entries);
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
  if (!folded || original.length > MAX_COMMAND_LENGTH) return null;
  const details = readDetails(original, folded, context.today);
  const { amount, weekdays, range, title } = details;
  const isQuestion = original.includes('?') || has(folded, QUESTION);

  const mentionsHabits = has(folded, 'thoi quen');
  if (!isQuestion && !amount) {
    const setting = readSetting(folded);
    if (setting) return act(setting);
  }

  if (!isQuestion) {
    const goalName = amount ? null : readGoalName(original);
    if (goalName) return act({ type: 'set_goal', title: goalName });
    const profile = readProfileChange(original, folded);
    if (profile) return act(profile);
    const fixedItems = context.fixedItems ?? [];
    const fixed = readFixedCommand({ folded, amount, title, fixedItems, mentioned: findMentioned(folded, fixedItems) });
    if (fixed?.type === 'ask') return { ...fixed, text: original };
    if (fixed) return act(fixed);
  }

  // Entries already in the ledger and planned entries, when the student says which of the two.
  if (!isQuestion && !mentionsHabits && has(folded, REMOVE) && has(folded, 'khoan|giao dich|ghi nham') && !has(folded, 'lich|sap toi|tuong lai')) {
    const entry = findEntryToRemove(folded, context, range && !range.isRange && range.startDate <= context.today ? range.startDate : null);
    if (entry) return act({ type: 'remove_entry', entry });
  }
  const mentioned = findMentioned(folded, context.habits);
  const mentionedPlan =
    !mentionsHabits && (!mentioned || has(folded, 'lich|ke hoach|sap toi|tuong lai'))
      ? findMentioned(folded, (context.plans ?? []).filter((plan) => plan.endDate >= context.today))
      : null;
  if (mentionedPlan && !isQuestion && !amount && range && !range.isRange && has(folded, `${REMOVE}|khong|nghi`)) {
    const { id, title: planTitle } = mentionedPlan;
    if (range.startDate >= context.today && isPlannedOn(mentionedPlan, range.startDate)) {
      return act({ type: 'skip_plan_day', planId: id, title: planTitle, date: range.startDate });
    }
  }
  if (mentionedPlan && !isQuestion && !(amount && weekdays.recurring && !has(folded, CHANGE))) {
    if (has(folded, REMOVE) && !amount) return act({ type: 'remove_plan', planId: mentionedPlan.id, title: mentionedPlan.title });
    if (has(folded, CHANGE) && (amount || range || weekdays.weekdays.length > 0)) {
      const { title: planTitle, kind, categoryId, amountVnd, startDate, endDate } = mentionedPlan;
      return act({
        type: 'update_plan',
        planId: mentionedPlan.id,
        draft: {
          title: planTitle, kind, categoryId, startDate,
          amountVnd: amount?.value ?? amountVnd,
          endDate: range && range.endDate >= context.today ? range.endDate : endDate,
          weekdays: weekdays.weekdays.length > 0 ? weekdays.weekdays : mentionedPlan.weekdays,
        },
      });
    }
  }

  // Habits the student names: pause, forget or change.
  if (mentioned && !isQuestion && !amount && has(folded, 'tam (?:dung|ngung|nghi)|bat lai|nhac lai|goi y lai')) {
    const active = !has(folded, 'tam (?:dung|ngung|nghi)');
    return act({ type: 'set_habit_active', habitId: mentioned.id, title: mentioned.title, active });
  }
  const stops =
    has(folded, 'xoa|quen di|ngung|dung nhac') ||
    /(?<![a-z])khong (?:con )?.*(?<![a-z])nua(?![a-z])/.test(folded) ||
    has(folded, 'khong con') ||
    (mentionsHabits && has(folded, 'bo'));
  if (stops && !isQuestion) {
    if (mentioned) return act({ type: 'remove_habit', habitId: mentioned.id, title: mentioned.title });
    if (mentionsHabits) return act(openScreen('/habits'));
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

  // Savings and the limit of one day.
  if (!isQuestion && !mentionsHabits) {
    const money = readMoneyCommand({
      original, folded, today: context.today, amount, range, recurring: weekdays.recurring,
    });
    if (money?.type === 'ask') return { ...money, text: original };
    if (money) return act(money);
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
    return act(openScreen('/transport', readDestination(original, folded)));
  }
  if (!amount && (has(folded, OPEN) || folded.split(/\s+/).length <= 3) && !has(folded, 'bao nhieu|goi y|tai sao')) {
    const screen = SCREENS.find(({ words }) => has(folded, words));
    if (screen) return act(openScreen(screen.route));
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

export type RequestResult =
  | { readonly type: 'actions'; readonly actions: readonly AppAction[] }
  | Extract<CommandResult, { type: 'ask' }>
  /** "Lập kế hoạch giúp mình": the assistant works out the steps from the student's own numbers. */
  | { readonly type: 'plan' };

const MAX_STEPS = 6;
const STEP_BREAK = /\s*[;\n]+\s*|,?\s+(?:rồi|sau đó|đồng thời|xong|roi|sau do|dong thoi)\s+|,\s+|\s+(?:và|va)\s+/iu;
const PLAN_REQUEST =
  '(?:lap|len|tao|xay dung|soan|dua ra|goi y) (?:cho (?:minh|toi|em|tui) )?(?:mot |1 )?(?:ke hoach|giai phap|lo trinh)|tu len ke hoach|(?:giup|chi) (?:minh|toi|em) (?:tiet kiem|dat muc tieu|giam chi)|lam sao (?:de )?(?:tiet kiem|dat muc tieu|giam chi)|goi y tiet kiem|nen lam gi';

/**
 * Reads a whole request, which may hold several steps: "thêm 50k vào heo rồi hôm nay chỉ tiêu 100k".
 * It is split only when every part is a complete command, so "bánh mì và sữa 30k" stays one purchase.
 */
export function interpretRequest(input: string, context: CommandContext): RequestResult | null {
  const text = input.normalize('NFC').trim();
  if (text.length > MAX_COMMAND_LENGTH) return null;
  const folded = foldVietnamese(text);
  if (!findAmount(folded) && has(folded, PLAN_REQUEST)) return { type: 'plan' };

  const parts = text.split(STEP_BREAK).filter((part) => part.trim());
  if (parts.length > 1 && parts.length <= MAX_STEPS) {
    const actions = parts.flatMap((part) => {
      const result = interpretCommand(part, context);
      return result?.type === 'action' && result.action.type !== 'navigate' ? [result.action] : [];
    });
    if (actions.length === parts.length) return { type: 'actions', actions };
  }
  const single = interpretCommand(text, context);
  return single?.type === 'action' ? { type: 'actions', actions: [single.action] } : single;
}
