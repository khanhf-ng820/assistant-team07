import { addDays, recommendSavings } from '../savings/goal';
import { CATEGORIES, type CategoryId, formatShortDate, formatVND, isDailyExpense, type Transaction } from '../types/transaction';
import type { ActionContext } from './appActions';
import type { AppAction } from './commands';
import type { Habit } from './types';
import { formatWeekdays } from './vietnamese';

/** One problem in the student's numbers, with what to do about it and the change that does it. */
export interface Solution {
  readonly id: string;
  readonly tone: 'warning' | 'info' | 'positive';
  readonly title: string;
  readonly problem: string;
  readonly steps: readonly string[];
  readonly actions: readonly AppAction[];
}

const WEEK = 7;
const MIN_LIMIT = 10_000;
/** Smaller changes are noise in a week of student spending. */
const MIN_INCREASE = 20_000;
const MIN_INCREASE_SHARE = 0.2;
/** Share of the daily allowance that can go to savings without squeezing the essentials. */
const COMFORTABLE_SAVING_SHARE = 0.3;

const floorTo = (value: number, step = 1_000) => Math.floor(value / step) * step;
const ceilTo = (value: number, step = 1_000) => Math.ceil(value / step) * step;

function totalsByCategory(transactions: readonly Transaction[], from: string, to: string): Map<CategoryId, number> {
  const totals = new Map<CategoryId, number>();
  for (const tx of transactions) {
    if (!isDailyExpense(tx) || tx.date < from || tx.date > to) continue;
    totals.set(tx.categoryId, (totals.get(tx.categoryId) ?? 0) + tx.amount);
  }
  return totals;
}

const weeklyCost = (habit: Habit) => (habit.amountVnd ?? 0) * habit.weekdays.length;

/** Halves the days of the habit that costs most, which saves money without giving it up. */
function trimHabit(habits: readonly Habit[]): { readonly step: string; readonly action: AppAction; readonly savedVnd: number } | null {
  const habit = habits
    .filter((item) => item.status === 'active' && item.amountVnd !== null && item.weekdays.length > 1)
    .sort((a, b) => weeklyCost(b) - weeklyCost(a))[0];
  if (!habit) return null;
  // Every other day, so the days that stay are spread over the week.
  const weekdays = habit.weekdays.filter((_, index) => index % 2 === 0);
  const savedVnd = weeklyCost(habit) - (habit.amountVnd ?? 0) * weekdays.length;
  return {
    savedVnd,
    step: `Bớt “${habit.title}” còn ${weekdays.length} buổi (${formatWeekdays(weekdays)}), đỡ ${formatVND(savedVnd)} mỗi tuần.`,
    action: {
      type: 'update_habit',
      habitId: habit.id,
      draft: { title: habit.title, categoryId: habit.categoryId, amountVnd: habit.amountVnd, weekdays, partOfDay: habit.partOfDay },
    },
  };
}

function overspentToday(context: ActionContext): Solution | null {
  const { money, dailyLimitVnd } = context;
  if (!money || dailyLimitVnd === null || money.spentTodayVnd <= dailyLimitVnd) return null;
  const overVnd = money.spentTodayVnd - dailyLimitVnd;
  const laterDays = money.daysRemaining - 1;
  const laterVnd = laterDays > 0 ? floorTo(money.safeToSpendVnd / laterDays) : 0;
  const usualVnd = context.usualDailyLimitVnd ?? dailyLimitVnd;
  const canLower = laterVnd >= MIN_LIMIT && laterVnd < usualVnd;
  return {
    id: 'overspent',
    tone: 'warning',
    title: `Hôm nay vượt hạn mức ${formatVND(overVnd)}`,
    problem: `Bạn đã chi ${formatVND(money.spentTodayVnd)}, hạn mức là ${formatVND(dailyLimitVnd)}.`,
    steps: [
      'Dừng các khoản chưa cần trong phần còn lại của hôm nay.',
      canLower
        ? `Từ mai chi tối đa ${formatVND(laterVnd)} mỗi ngày là vẫn đủ đến hết tháng.`
        : laterDays > 0 && laterVnd < MIN_LIMIT
          ? 'Ngân sách tháng này gần hết, hãy ưu tiên ăn uống và đi lại.'
          : 'Các ngày còn lại vẫn đủ tiền nếu bạn giữ hạn mức hiện tại.',
    ],
    actions: canLower ? [{ type: 'set_daily_limit', amountVnd: laterVnd }] : [],
  };
}

/** Savings and bills hold more than there is, so every day's limit is zero until some of it comes back. */
function overcommitted({ money }: ActionContext): Solution | null {
  const shortVnd = -(money?.remainingVnd ?? 0);
  if (!money || shortVnd <= 0) return null;
  const amountVnd = Math.min(money.savedVnd, ceilTo(shortVnd + MIN_LIMIT * money.daysRemaining));
  return {
    id: 'overcommitted',
    tone: 'warning',
    title: `Tháng này đang thiếu ${formatVND(shortVnd)}`,
    problem: `Heo và khoản cố định đang giữ nhiều hơn số tiền bạn có, nên mỗi ngày không còn gì để chi.`,
    steps: [
      amountVnd > 0
        ? `Rút ${formatVND(amountVnd)} từ heo để có ít nhất ${formatVND(MIN_LIMIT)} mỗi ngày đến kỳ lương.`
        : 'Chỉ chi khoản thật cần cho đến kỳ lương, và xem lại các khoản cố định.',
    ],
    actions: amountVnd > 0 ? [{ type: 'withdraw_savings', amountVnd }] : [],
  };
}

function risingCategory(context: ActionContext, transactions: readonly Transaction[]): Solution | null {
  const { today } = context;
  const current = totalsByCategory(transactions, addDays(today, 1 - WEEK), today);
  const previous = totalsByCategory(transactions, addDays(today, 1 - 2 * WEEK), addDays(today, -WEEK));
  const rising = [...current]
    .map(([categoryId, amount]) => ({ categoryId, amount, before: previous.get(categoryId) ?? 0 }))
    // Without spending the week before there is nothing to compare with.
    .filter(({ amount, before }) => before > 0 && amount - before >= Math.max(MIN_INCREASE, before * MIN_INCREASE_SHARE))
    .sort((a, b) => b.amount - b.before - (a.amount - a.before))[0];
  if (!rising) return null;

  const { categoryId, amount, before } = rising;
  const name = CATEGORIES[categoryId].name;
  const cutVnd = ceilTo((amount - before) / WEEK);
  const trimmed = trimHabit(context.habits.filter((habit) => habit.categoryId === categoryId));
  const usualVnd = context.usualDailyLimitVnd ?? context.dailyLimitVnd;
  const lowerVnd = usualVnd === null ? 0 : floorTo(usualVnd - cutVnd);
  return {
    id: `rising-${categoryId}`,
    tone: 'warning',
    title: `${name} tăng ${formatVND(amount - before)} so với tuần trước`,
    problem: `7 ngày qua bạn chi ${formatVND(amount)} cho nhóm này, tuần trước là ${formatVND(before)}.`,
    steps: [
      ...(trimmed ? [trimmed.step] : []),
      `Giảm khoảng ${formatVND(cutVnd)} mỗi ngày ở nhóm ${name.toLowerCase()} để về lại mức cũ.`,
    ],
    actions: trimmed ? [trimmed.action] : lowerVnd >= MIN_LIMIT ? [{ type: 'set_daily_limit', amountVnd: lowerVnd }] : [],
  };
}

function savingsStep(context: ActionContext): Solution | null {
  const { goal, money, today } = context;
  if (!money) return null;
  if (!goal) {
    return {
      id: 'no-goal',
      tone: 'info',
      title: 'Chưa có mục tiêu tiết kiệm',
      problem: 'Khi có mục tiêu, mình tính được mỗi ngày bạn cần để dành bao nhiêu.',
      steps: ['Nhắn cho trợ lý, ví dụ: “Tiết kiệm 5 triệu để mua laptop trước 30/6”.'],
      actions: [],
    };
  }
  const need = recommendSavings({ targetVnd: goal.targetVnd, savedVnd: money.savedVnd, today, deadline: goal.deadline });
  if (need.status === 'completed') return null;

  const allowanceVnd = context.calculatedDailyVnd ?? 0;
  const comfortableVnd = floorTo(allowanceVnd * COMFORTABLE_SAVING_SHARE);
  const isOverdue = need.dailyVnd === null;
  if (need.dailyVnd === null || need.dailyVnd > Math.max(comfortableVnd, MIN_LIMIT) * 2) {
    const perDay = Math.max(comfortableVnd, 5_000);
    const deadline = addDays(today, Math.min(3_650, Math.ceil(need.remainingVnd / perDay)));
    return {
      id: 'goal-too-tight',
      tone: 'warning',
      title: isOverdue ? 'Mục tiêu đã quá hạn' : 'Mục tiêu đang quá sức',
      problem:
        need.dailyVnd === null
          ? `Còn thiếu ${formatVND(need.remainingVnd)} mà hạn ${formatShortDate(goal.deadline)} đã qua.`
          : `Cần để dành ${formatVND(need.dailyVnd)} mỗi ngày, nhiều hơn mức ngân sách chịu được.`,
      steps: [
        `Dời hạn đến ${formatShortDate(deadline)}, khi đó mỗi ngày chỉ cần khoảng ${formatVND(perDay)}.`,
        'Có khoản thu bất ngờ thì cất ngay một phần để về đích sớm hơn.',
      ],
      actions: deadline > goal.deadline ? [{ type: 'set_goal', deadline }] : [],
    };
  }

  // The day's share goes into the jar by itself, so there is nothing to ask for.
  if (context.autoSave) return null;
  if (money.savedTodayVnd === null) return null;
  const missingVnd = need.dailyVnd - money.savedTodayVnd;
  const amountVnd = Math.min(ceilTo(missingVnd), need.remainingVnd, floorTo(money.allocatableVnd));
  if (missingVnd <= 0 || amountVnd < 1_000) return null;
  return {
    id: 'save-today',
    tone: 'info',
    title: `Hôm nay cất ${formatVND(amountVnd)} vào heo`,
    problem: `Để kịp “${goal.title}” trước ${formatShortDate(goal.deadline)}, mỗi ngày cần ${formatVND(need.dailyVnd)}, mỗi tháng ${formatVND(need.thirtyDayVnd)}.`,
    steps: ['Cất tiền trước rồi mới tiêu, phần còn lại là của hôm nay.'],
    actions: [{ type: 'save_money', amountVnd }],
  };
}

function costlyHabit(context: ActionContext): Solution | null {
  const limitVnd = context.usualDailyLimitVnd ?? context.dailyLimitVnd;
  if (!limitVnd) return null;
  const habits = context.habits.filter((habit) => weeklyCost(habit) >= limitVnd * WEEK * 0.2);
  const trimmed = trimHabit(habits);
  if (!trimmed) return null;
  const total = habits.reduce((sum, habit) => sum + weeklyCost(habit), 0);
  return {
    id: 'costly-habit',
    tone: 'info',
    title: `Có thể đỡ ${formatVND(trimmed.savedVnd)} mỗi tuần`,
    problem: `Các khoản lặp lại lớn nhất đang tốn ${formatVND(total)} mỗi tuần.`,
    steps: [trimmed.step],
    actions: [trimmed.action],
  };
}

/** Up to three solutions, most urgent first. Plain arithmetic on the student's numbers, no AI. */
export function buildSolutions(context: ActionContext, transactions: readonly Transaction[]): Solution[] {
  if (!context.money) return [];
  const short = overcommitted(context);
  // With nothing left for the month, being over today's zero limit is the same problem.
  const overspent = short ? null : overspentToday(context);
  const rising = risingCategory(context, transactions);
  const found = [short, overspent, rising, short ? null : savingsStep(context), rising ? null : costlyHabit(context)].filter(
    (solution): solution is Solution => solution !== null
  );
  if (found.length > 0) return found.slice(0, 3);
  const leftVnd = Math.max(0, (context.dailyLimitVnd ?? 0) - context.money.spentTodayVnd);
  return [
    {
      id: 'on-track',
      tone: 'positive',
      title: 'Bạn đang đi đúng nhịp',
      problem: `Hôm nay còn ${formatVND(Math.min(leftVnd, context.money.safeToSpendVnd))} để chi và không có khoản nào tăng bất thường.`,
      steps: [context.autoSave ? 'Cuối ngày còn dư thì heo tự cất phần của hôm nay.' : 'Cuối ngày còn dư bao nhiêu, cất một nửa vào heo.'],
      actions: [],
    },
  ];
}

/** What to save and spend each day until the end of the month, also when nothing is wrong. */
function dailyRhythm(context: ActionContext): Solution | null {
  const { goal, money, today } = context;
  if (!money) return null;
  const need = goal
    ? recommendSavings({ targetVnd: goal.targetVnd, savedVnd: money.savedVnd, today, deadline: goal.deadline })
    : null;
  const saveVnd = need?.dailyVnd ?? 0;
  const perDayVnd = (money.safeToSpendVnd + money.spentTodayVnd) / Math.max(1, money.daysRemaining);
  const spendVnd = floorTo(perDayVnd - saveVnd);
  if (spendVnd < MIN_LIMIT) return null;
  const usualVnd = context.usualDailyLimitVnd ?? context.dailyLimitVnd;
  const routineVnd = context.habits
    .filter((habit) => habit.status === 'active')
    .reduce((sum, habit) => sum + weeklyCost(habit), 0);
  return {
    id: 'daily-rhythm',
    tone: 'info',
    title: `Nhịp chi tiêu ${money.daysRemaining} ngày tới`,
    problem: `Bạn còn ${formatVND(money.safeToSpendVnd)} để chi đến hết tháng.`,
    steps: [
      ...(need?.dailyVnd && need.thirtyDayVnd && goal
        ? [`Để dành ${formatVND(need.dailyVnd)} mỗi ngày, khoảng ${formatVND(need.thirtyDayVnd)} mỗi tháng, cho “${goal.title}”.`]
        : []),
      `Chi tối đa ${formatVND(spendVnd)} mỗi ngày.`,
      ...(routineVnd > 0
        ? [`Các khoản quen thuộc tốn khoảng ${formatVND(routineVnd)} mỗi tuần, còn ${formatVND(Math.max(0, spendVnd * WEEK - routineVnd))} cho việc khác.`]
        : []),
    ],
    actions: usualVnd !== null && spendVnd < usualVnd ? [{ type: 'set_daily_limit', amountVnd: spendVnd }] : [],
  };
}

/** The answer to "Lập kế hoạch giúp mình": problems first, then the rhythm for the rest of the month. */
export function buildPlan(context: ActionContext, solutions: readonly Solution[]): Solution[] {
  const rhythm = dailyRhythm(context);
  const plan = [...solutions.filter(({ id }) => id !== 'on-track'), ...(rhythm ? [rhythm] : [])];
  return plan.length > 0 ? plan : [...solutions];
}

/** The same setting is changed once per plan; the first, most urgent solution decides. */
export function planActions(solutions: readonly Solution[]): AppAction[] {
  const seen = new Set<string>();
  return solutions.flatMap(({ actions }) =>
    actions.filter((action) => {
      const key = action.type === 'update_habit' ? `${action.type}-${action.habitId}` : action.type;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
  );
}

export function describePlan(solutions: readonly Solution[]): string {
  const lines = solutions.map(({ title, problem, steps }, index) =>
    [`${index + 1}. ${title}`, problem, ...steps.map((step) => `• ${step}`)].join('\n')
  );
  const ending = planActions(solutions).length > 0
    ? 'Bạn xem các bước bên dưới, đồng ý bước nào thì xác nhận bước đó.'
    : 'Hiện chưa cần thay đổi gì trong ứng dụng.';
  return ['Mình xem sổ chi và lập kế hoạch như sau:', ...lines, ending].join('\n\n');
}
