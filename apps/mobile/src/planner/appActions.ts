import type { ChatAction } from '../api/contracts';
import { addDays, parseLocalDate } from '../savings/goal';
import { dailyNeedChange } from '../savings/plan';
import { formatShortDate, formatVND } from '../types/transaction';
import type { AppAction, RecordedEntry } from './commands';
import { countOccurrences, habitKey } from './engine';
import { type AppRoute, openScreen, ROUTE_LABELS } from './routes';
import {
  ALL_WEEKDAYS, type Habit, type HabitDraft, type PartOfDay, type PlanDraft, type PlannedEntry, type Weekday,
} from './types';
import { formatWeekdays, inferCategory, PART_OF_DAY_LABELS, sortWeekdays } from './vietnamese';

export interface GoalValues {
  readonly title: string;
  readonly targetVnd: number;
  readonly deadline: string;
}

/** Today's money, or null in the context while the budget has not been read. */
export interface MoneyContext {
  readonly savedVnd: number;
  /** Null while the history of savings has not been read. */
  readonly savedTodayVnd: number | null;
  /** The most that can still be put into savings. */
  readonly allocatableVnd: number;
  readonly safeToSpendVnd: number;
  readonly spentTodayVnd: number;
  /** Days left in the month, today included. */
  readonly daysRemaining: number;
}

export interface ActionContext {
  readonly today: string;
  readonly habits: readonly Habit[];
  readonly plans?: readonly PlannedEntry[];
  /** Newest first. */
  readonly entries?: readonly RecordedEntry[];
  readonly money?: MoneyContext | null;
  /** The limit of days without their own; differs from `dailyLimitVnd` when today has a special limit. */
  readonly usualDailyLimitVnd?: number | null;
  readonly getDailyLimit?: (date: string) => number;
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
  /** The change is impossible as it stands, so there is nothing to confirm. */
  readonly blocked?: boolean;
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

function planRows(draft: PlanDraft): ActionSummary['rows'] {
  const count = countOccurrences(draft);
  return [
    { label: 'Mỗi lần', value: `${draft.kind === 'income' ? '+' : ''}${formatVND(draft.amountVnd)}` },
    draft.startDate === draft.endDate
      ? { label: 'Ngày', value: formatShortDate(draft.startDate) }
      : { label: 'Lịch', value: `${formatWeekdays(draft.weekdays)}, ${formatShortDate(draft.startDate)} đến ${formatShortDate(draft.endDate)}` },
    ...(count > 1 ? [{ label: 'Tổng cộng', value: `${formatVND(count * draft.amountVnd)} (${count} lần)` }] : []),
  ];
}

const dayLabel = (date: string, today: string) =>
  date === today ? 'Hôm nay' : date === addDays(today, 1) ? 'Ngày mai' : formatShortDate(date);

/** "Để dành mỗi ngày" before and after savings change, so the student sees the price of a withdrawal. */
function dailyNeedRow({ goal, money, today }: ActionContext, nextSavedVnd: number): ActionSummary['rows'] {
  if (!goal || !money) return [];
  const need = dailyNeedChange({ ...goal, today, savedVnd: money.savedVnd, nextSavedVnd });
  if (need.afterVnd === null) return nextSavedVnd >= goal.targetVnd ? [{ label: 'Mục tiêu', value: 'Đạt đủ' }] : [];
  return [{ label: 'Cần mỗi ngày', value: change(need.beforeVnd === null ? undefined : formatVND(need.beforeVnd), formatVND(need.afterVnd)) }];
}

function describeDayLimit(action: Extract<AppAction, { type: 'set_day_limit' }>, context: ActionContext): ActionSummary {
  const { money, today } = context;
  const isToday = action.date === today;
  const usual = context.usualDailyLimitVnd ?? context.dailyLimitVnd;
  const before = context.getDailyLimit?.(action.date) ?? usual;
  const next = action.amountVnd ?? usual;
  const laterDays = (money?.daysRemaining ?? 1) - 1;
  // What today may still use is set aside; the other days of the month share the rest.
  const later =
    money && isToday && laterDays > 0 && next !== null
      ? Math.max(0, Math.floor((money.safeToSpendVnd - Math.max(0, next - money.spentTodayVnd)) / laterDays))
      : null;
  const available = money ? money.safeToSpendVnd + (isToday ? money.spentTodayVnd : 0) : null;
  return {
    heading: action.amountVnd === null ? 'Bỏ hạn mức riêng' : 'Hạn mức cho một ngày',
    rows: [
      { label: 'Ngày', value: dayLabel(action.date, today) },
      { label: 'Hạn mức', value: change(before === null ? undefined : formatVND(before), next === null ? 'Theo ngân sách' : formatVND(next)) },
      ...(later === null ? [] : [{ label: 'Ngày khác', value: `Còn ${formatVND(later)} mỗi ngày đến hết tháng` }]),
    ],
    confirmLabel: 'Xác nhận',
    doneLabel: action.amountVnd === null ? 'Đã bỏ hạn mức riêng' : 'Đã đặt hạn mức',
    ...(action.amountVnd !== null && available !== null && action.amountVnd > available
      ? { warning: `Mức này cao hơn ${formatVND(available)} bạn còn được chi trong tháng.` }
      : isToday && action.amountVnd !== null && money && action.amountVnd < money.spentTodayVnd
        ? { warning: `Hôm nay bạn đã chi ${formatVND(money.spentTodayVnd)}, nhiều hơn mức này.` }
        : {}),
  };
}

export function describeAction(action: AppAction, context: ActionContext): ActionSummary {
  switch (action.type) {
    case 'set_theme':
      return { heading: action.mode === 'dark' ? 'Giao diện tối' : 'Giao diện sáng', rows: [], confirmLabel: 'Đổi lại', doneLabel: 'Đã đổi' };
    case 'set_bubble':
      return {
        heading: action.visible ? 'Hiện bong bóng trợ lý' : 'Ẩn bong bóng trợ lý',
        rows: action.visible ? [] : [{ label: 'Bật lại', value: 'Hồ sơ → Cài đặt' }],
        confirmLabel: 'Áp dụng', doneLabel: 'Đã đổi',
      };
    case 'set_day_limit':
      return describeDayLimit(action, context);
    case 'save_money': {
      const { money, goal } = context;
      const next = (money?.savedVnd ?? 0) + action.amountVnd;
      const warning = !goal
        ? 'Bạn chưa có mục tiêu tiết kiệm. Nhắn cho mình, ví dụ: “Tiết kiệm 5 triệu trước 30/6”.'
        : money && action.amountVnd > money.allocatableVnd
          ? `Bạn chỉ còn ${formatVND(money.allocatableVnd)} có thể cất vào heo.`
          : undefined;
      return {
        heading: 'Thêm tiền tiết kiệm',
        rows: [
          { label: 'Cất vào heo', value: formatVND(action.amountVnd) },
          ...(money && goal ? [{ label: 'Trong heo', value: change(formatVND(money.savedVnd), formatVND(next)) }] : []),
          ...(warning ? [] : dailyNeedRow(context, next)),
        ],
        confirmLabel: 'Cất vào heo',
        doneLabel: 'Đã cất vào heo',
        ...(warning ? { warning, blocked: true } : {}),
      };
    }
    case 'withdraw_savings': {
      const { money, goal } = context;
      const next = (money?.savedVnd ?? 0) - action.amountVnd;
      const warning = !goal
        ? 'Bạn chưa có tiền tiết kiệm để rút.'
        : money && next < 0
          ? `Trong heo chỉ còn ${formatVND(money.savedVnd)}.`
          : undefined;
      return {
        heading: 'Rút tiền tiết kiệm',
        rows: [
          { label: 'Rút ra', value: formatVND(action.amountVnd) },
          ...(money && !warning ? [{ label: 'Trong heo', value: change(formatVND(money.savedVnd), formatVND(next)) }] : []),
          ...(warning ? [] : dailyNeedRow(context, next)),
        ],
        confirmLabel: 'Rút tiền',
        doneLabel: 'Đã rút, lý do được lưu trong lịch sử',
        ...(warning ? { warning, blocked: true } : {}),
      };
    }
    case 'update_plan':
      return { heading: `Sửa lịch: ${action.draft.title}`, rows: planRows(action.draft), confirmLabel: 'Lưu', doneLabel: 'Đã sửa lịch' };
    case 'remove_plan':
      return {
        heading: `Hủy lịch: ${action.title}`,
        rows: [{ label: 'Kết quả', value: 'Các ngày sắp tới không tự ghi nữa' }],
        confirmLabel: 'Hủy lịch',
        doneLabel: 'Đã hủy lịch',
      };
    case 'remove_entry':
      return {
        heading: `Xóa khoản: ${action.entry.title}`,
        rows: [
          { label: 'Số tiền', value: formatVND(action.entry.amountVnd) },
          { label: 'Ngày', value: dayLabel(action.entry.date, context.today) },
        ],
        confirmLabel: 'Xóa',
        doneLabel: 'Đã xóa khỏi sổ',
      };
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
      return {
        heading: draft.title,
        rows: planRows(draft),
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
    case 'set_theme':
      return action.mode === 'dark' ? 'Mình đã chuyển sang giao diện tối.' : 'Mình đã chuyển sang giao diện sáng.';
    case 'set_bubble':
      return action.visible
        ? 'Mình đã hiện lại bong bóng trợ lý.'
        : 'Mình đã ẩn bong bóng. Bật lại trong Hồ sơ, mục Cài đặt, hoặc nhắn “hiện bong bóng”.';
    case 'set_day_limit':
      return 'Mình chỉ đổi hạn mức của ngày này, các ngày khác được tính lại. Bạn xem nhé.';
    case 'withdraw_savings':
      return action.reason
        ? 'Bạn xem lại số tiền và lý do rồi xác nhận nhé.'
        : 'Bạn cho mình biết lý do rút để sau này xem lại được nhé.';
    default:
      return 'Bạn xem lại rồi xác nhận nhé.';
  }
}

const PARTS: readonly PartOfDay[] = ['morning', 'noon', 'afternoon', 'evening'];
const isDate = (value: string | null | undefined): value is string => Boolean(value) && parseLocalDate(value as string) !== null;

/** Checks a proposal from Gemini again on the device; anything incomplete is dropped, not guessed. */
export function fromChatAction(
  raw: ChatAction,
  context: Pick<ActionContext, 'today' | 'habits' | 'plans' | 'entries'>
): AppAction | null {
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
    case 'set_day_limit': {
      const date = isDate(raw.start_date) ? raw.start_date : context.today;
      if (date < context.today || Boolean(amount) === Boolean(raw.clear_limit)) return null;
      return { type: 'set_day_limit', date, amountVnd: amount };
    }
    case 'save_money':
      return amount ? { type: 'save_money', amountVnd: amount } : null;
    case 'withdraw_savings': {
      const reason = raw.reason?.trim();
      return amount ? { type: 'withdraw_savings', amountVnd: amount, ...(reason ? { reason } : {}) } : null;
    }
    case 'remove_entry': {
      const key = habitKey(title);
      const date = isDate(raw.start_date) ? raw.start_date : null;
      // A name, or both the amount and the day; less than that could mean any entry.
      if (!key && !(amount && date)) return null;
      const entry = context.entries?.find(
        (item) =>
          (!key || ` ${habitKey(item.title)} `.includes(` ${key} `)) &&
          (!amount || item.amountVnd === amount) &&
          (!date || item.date === date)
      );
      return entry ? { type: 'remove_entry', entry } : null;
    }
    case 'update_plan':
    case 'remove_plan': {
      const plan = context.plans?.find((item) => habitKey(item.title) === habitKey(title) && item.endDate >= context.today);
      if (!plan) return null;
      if (raw.type === 'remove_plan') return { type: 'remove_plan', planId: plan.id, title: plan.title };
      const endDate = isDate(raw.end_date) && raw.end_date >= context.today ? raw.end_date : null;
      if (!amount && !endDate && !raw.weekdays?.length) return null;
      const draft: PlanDraft = {
        title: plan.title, kind: plan.kind, categoryId: plan.categoryId, startDate: plan.startDate,
        amountVnd: amount ?? plan.amountVnd,
        endDate: endDate ?? plan.endDate,
        weekdays: raw.weekdays?.length ? weekdays : plan.weekdays,
      };
      return countOccurrences(draft) > 0 ? { type: 'update_plan', planId: plan.id, draft } : null;
    }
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
