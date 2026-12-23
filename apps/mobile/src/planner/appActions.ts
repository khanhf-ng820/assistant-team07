import type { ChatAction } from '../api/contracts';
import { addDays, parseLocalDate } from '../savings/goal';
import { formatShortDate, formatVND } from '../types/transaction';
import type { AppAction } from './commands';
import { countOccurrences, habitKey } from './engine';
import { type AppRoute, openScreen, ROUTE_LABELS } from './routes';
import { ALL_WEEKDAYS, type Habit, type HabitDraft, type PartOfDay, type Weekday } from './types';
import { formatWeekdays, inferCategory, PART_OF_DAY_LABELS, sortWeekdays } from './vietnamese';

export interface GoalValues {
  readonly title: string;
  readonly targetVnd: number;
  readonly deadline: string;
}

export interface ActionContext {
  readonly today: string;
  readonly habits: readonly Habit[];
  readonly goal: GoalValues | null;
  /** Both are null while the server's budget has not been read. */
  readonly dailyLimitVnd: number | null;
  /** What the budget allows per day before the student's own target. */
  readonly calculatedDailyVnd: number | null;
}

export interface ActionSummary {
  readonly heading: string;
  readonly rows: readonly { readonly label: string; readonly value: string }[];
  readonly confirmLabel: string;
  readonly doneLabel: string;
  readonly warning?: string;
}

/** Actions that change the budget or ledger, which are refused while the server's budget is unavailable. */
export function writesBudget(action: AppAction): boolean {
  return action.type === 'record' || action.type === 'set_goal' || action.type === 'set_daily_limit';
}

/** A goal change names only what the student mentioned; the rest comes from the current goal. */
export function resolveGoal(
  action: Extract<AppAction, { type: 'set_goal' }>,
  context: Pick<ActionContext, 'goal' | 'today'>
): GoalValues | null {
  const targetVnd = action.targetVnd ?? context.goal?.targetVnd;
  if (!targetVnd) return null;
  return {
    title: action.title ?? context.goal?.title ?? 'Mục tiêu tiết kiệm',
    targetVnd,
    deadline: action.deadline ?? context.goal?.deadline ?? addDays(context.today, 90),
  };
}

const change = (before: string | undefined, after: string) =>
  before && before !== after ? `${before} → ${after}` : after;

function habitRows(draft: HabitDraft): ActionSummary['rows'] {
  return [
    { label: 'Khi nào', value: [formatWeekdays(draft.weekdays), draft.partOfDay ? PART_OF_DAY_LABELS[draft.partOfDay].toLowerCase() : null].filter(Boolean).join(', ') },
    { label: 'Mỗi lần', value: draft.amountVnd === null ? 'Chưa rõ, CARENTA sẽ gợi ý mức vừa ngân sách' : formatVND(draft.amountVnd) },
  ];
}

export function describeAction(action: AppAction, context: ActionContext): ActionSummary {
  switch (action.type) {
    case 'navigate':
      return {
        heading: action.label,
        rows: action.destination ? [{ label: 'Điểm đến', value: action.destination }] : [],
        confirmLabel: 'Mở',
        doneLabel: 'Mở lại',
      };
    case 'set_goal': {
      const goal = resolveGoal(action, context);
      const before = context.goal;
      return {
        heading: before ? 'Đổi mục tiêu tiết kiệm' : 'Đặt mục tiêu tiết kiệm',
        rows: goal
          ? [
              { label: 'Mục tiêu', value: change(before?.title, goal.title) },
              { label: 'Số tiền', value: change(before ? formatVND(before.targetVnd) : undefined, formatVND(goal.targetVnd)) },
              { label: 'Hạn', value: change(before ? formatShortDate(before.deadline) : undefined, formatShortDate(goal.deadline)) },
            ]
          : [],
        confirmLabel: 'Xác nhận',
        doneLabel: 'Đã cập nhật mục tiêu',
        ...(goal ? {} : { warning: 'Mục tiêu này chưa có số tiền. Bạn cho mình biết cần để dành bao nhiêu nhé.' }),
      };
    }
    case 'set_daily_limit': {
      const { dailyLimitVnd, calculatedDailyVnd } = context;
      const next = action.amountVnd ?? calculatedDailyVnd;
      return {
        heading: action.amountVnd === null ? 'Bỏ mức chi tự đặt' : 'Đổi mức chi mỗi ngày',
        rows: [
          { label: 'Mỗi ngày', value: change(dailyLimitVnd === null ? undefined : formatVND(dailyLimitVnd), next === null ? 'Theo ngân sách' : formatVND(next)) },
        ],
        confirmLabel: 'Xác nhận',
        doneLabel: 'Đã đổi mức chi',
        ...(action.amountVnd !== null && calculatedDailyVnd !== null && action.amountVnd > calculatedDailyVnd
          ? { warning: `Mức này cao hơn ${formatVND(calculatedDailyVnd)} mà ngân sách của bạn cho phép mỗi ngày.` }
          : {}),
      };
    }
    case 'add_plan': {
      const { draft } = action;
      const count = countOccurrences(draft);
      return {
        heading: draft.title,
        rows: [
          { label: 'Mỗi lần', value: `${draft.kind === 'income' ? '+' : ''}${formatVND(draft.amountVnd)}` },
          draft.startDate === draft.endDate
            ? { label: 'Ngày', value: formatShortDate(draft.startDate) }
            : { label: 'Lịch', value: `${formatWeekdays(draft.weekdays)}, ${formatShortDate(draft.startDate)} đến ${formatShortDate(draft.endDate)}` },
          ...(count > 1 ? [{ label: 'Tổng cộng', value: `${formatVND(count * draft.amountVnd)} (${count} lần)` }] : []),
        ],
        confirmLabel: 'Đặt lịch',
        doneLabel: 'Đã đặt lịch',
      };
    }
    case 'add_habit':
      return {
        heading: `Thói quen: ${action.draft.title}`, rows: habitRows(action.draft), confirmLabel: 'Lưu thói quen', doneLabel: 'Đã lưu thói quen',
      };
    case 'update_habit':
      return {
        heading: `Sửa thói quen: ${action.draft.title}`, rows: habitRows(action.draft), confirmLabel: 'Lưu', doneLabel: 'Đã sửa thói quen',
      };
    case 'remove_habit':
      return {
        heading: `Xóa thói quen: ${action.title}`,
        rows: [{ label: 'Kết quả', value: 'CARENTA ngừng gợi ý khoản này' }],
        confirmLabel: 'Xóa',
        doneLabel: 'Đã xóa thói quen',
      };
    case 'record':
      return {
        heading: action.title,
        rows: [
          { label: action.kind === 'income' ? 'Tiền vào' : 'Tiền ra', value: formatVND(action.amountVnd) },
          { label: 'Ngày', value: action.date === context.today ? 'Hôm nay' : formatShortDate(action.date) },
        ],
        confirmLabel: action.kind === 'income' ? 'Ghi khoản thu' : 'Ghi khoản chi',
        doneLabel: 'Đã ghi vào sổ',
      };
  }
}

/** The sentence shown above the card. */
export function introduceAction(action: AppAction): string {
  switch (action.type) {
    case 'navigate':
      return action.destination
        ? `Mình mở ${action.label} đến ${action.destination} cho bạn.`
        : `Mình mở ${action.label} cho bạn.`;
    case 'add_habit':
      return 'Mình sẽ nhớ thói quen này để gợi ý khoản chi đúng lúc. Bạn xem lại nhé.';
    case 'add_plan':
      return 'Mình đặt lịch như sau, đến ngày sẽ tự ghi vào sổ. Bạn xem lại nhé.';
    case 'remove_habit':
      return 'Bạn muốn mình quên thói quen này?';
    default:
      return 'Bạn xem lại rồi xác nhận nhé.';
  }
}

const PARTS: readonly PartOfDay[] = ['morning', 'noon', 'afternoon', 'evening'];
const isDate = (value: string | null | undefined): value is string => Boolean(value) && parseLocalDate(value as string) !== null;

/** Checks a proposal from Gemini again on the device; anything incomplete is dropped, not guessed. */
export function fromChatAction(raw: ChatAction, context: Pick<ActionContext, 'today' | 'habits'>): AppAction | null {
  const title = raw.title?.trim() ?? '';
  const amount = raw.amount ?? null;
  const weekdays = raw.weekdays?.length ? sortWeekdays(raw.weekdays as Weekday[]) : ALL_WEEKDAYS;
  switch (raw.type) {
    case 'navigate': {
      if (!raw.route || !Object.hasOwn(ROUTE_LABELS, raw.route)) return null;
      const route = raw.route as AppRoute;
      return openScreen(route, route === '/transport' ? raw.destination?.trim() : undefined);
    }
    case 'set_goal': {
      const deadline = isDate(raw.deadline) && raw.deadline > context.today ? raw.deadline : undefined;
      if (!title && !amount && !deadline) return null;
      return {
        type: 'set_goal', ...(title ? { title } : {}), ...(amount ? { targetVnd: amount } : {}), ...(deadline ? { deadline } : {}),
      };
    }
    case 'set_daily_limit':
      if (raw.clear_limit) return amount ? null : { type: 'set_daily_limit', amountVnd: null };
      return amount ? { type: 'set_daily_limit', amountVnd: amount } : null;
    case 'add_plan': {
      if (!title || !amount || !isDate(raw.start_date) || !isDate(raw.end_date) || raw.end_date < context.today) return null;
      const kind = raw.kind ?? 'expense';
      const draft = {
        title, kind, amountVnd: amount, weekdays, endDate: raw.end_date,
        startDate: raw.start_date < context.today ? context.today : raw.start_date,
        categoryId: kind === 'income' ? ('other' as const) : (raw.category ?? inferCategory(title)),
      };
      return countOccurrences(draft) > 0 ? { type: 'add_plan', draft } : null;
    }
    case 'add_habit': {
      if (!title) return null;
      const draft: HabitDraft = {
        title, weekdays, amountVnd: amount, categoryId: raw.category ?? inferCategory(title),
        partOfDay: PARTS.find((part) => part === raw.part_of_day) ?? null,
      };
      return { type: 'add_habit', draft };
    }
    case 'update_habit': {
      const habit = context.habits.find((item) => habitKey(item.title) === habitKey(title));
      const partOfDay = PARTS.find((part) => part === raw.part_of_day);
      if (!habit || !(amount || raw.weekdays?.length || partOfDay || raw.category)) return null;
      // Only what the student mentioned changes.
      const draft: HabitDraft = {
        title: habit.title,
        categoryId: raw.category ?? habit.categoryId,
        amountVnd: amount ?? habit.amountVnd,
        weekdays: raw.weekdays?.length ? weekdays : habit.weekdays,
        partOfDay: partOfDay ?? habit.partOfDay,
      };
      return { type: 'update_habit', habitId: habit.id, draft };
    }
    case 'remove_habit': {
      const habit = context.habits.find((item) => habitKey(item.title) === habitKey(title));
      return habit ? { type: 'remove_habit', habitId: habit.id, title: habit.title } : null;
    }
    case 'record': {
      if (!title || !amount) return null;
      const kind = raw.kind ?? 'expense';
      const date = isDate(raw.start_date) ? raw.start_date : context.today;
      if (date > context.today) return null;
      return {
        type: 'record', kind, title, amountVnd: amount, date,
        categoryId: kind === 'income' ? 'other' : (raw.category ?? inferCategory(title)),
      };
    }
  }
}
