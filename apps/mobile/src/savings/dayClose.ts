import type { GoalResponse, SavingsMovementResponse } from '../api/contracts';
import { computeDailyAllowance } from '../budget/allowance';
import { daysLeftInFinancialMonth } from '../budget/financialMonth';
import { paydayOf, unpaidBillsVnd } from '../planner/fixedItems';
import type { PlannedEntry } from '../planner/types';
import { isDailyExpense, isIncomeTransaction, type Transaction } from '../types/transaction';
import { addDays, recommendSavings, vietnamDateOf } from './goal';

/**
 * saved: the day's saving is in the jar. short: less was left, so the student decides.
 * none: nothing was left. no_goal: there is nothing to save for.
 */
export type DayStatus = 'saved' | 'short' | 'none' | 'no_goal';

export interface DayResult {
  readonly date: string;
  readonly status: DayStatus;
  /** What went into the jar by itself, or what is left to decide about when the day was short. */
  readonly amountVnd: number;
  readonly targetVnd: number;
}

/** What the phone remembers about finished days. */
export interface DayCloseState {
  /** null until the student was asked once. */
  readonly autoSave: boolean | null;
  /** The last finished day; every later one before today is still to be closed. */
  readonly closedThrough: string | null;
  /** The limit each finished day had, so its colour in the calendar never changes later. */
  readonly limits: Readonly<Record<string, number>>;
  /** Results the student has not seen yet. */
  readonly unseen: readonly DayResult[];
  /** Short days still waiting for an answer; they do not break the streak yet. */
  readonly pending: readonly DayResult[];
}

export const EMPTY_DAY_CLOSE: DayCloseState = { autoSave: null, closedThrough: null, limits: {}, unseen: [], pending: [] };
const MAX_LIMITS = 400;
/** Longer absences start here; writing a deposit for every day of a year would only delay the app. */
const MAX_DAYS_BACK = 62;

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
const movedVnd = (movements: readonly SavingsMovementResponse[]) =>
  sum(movements.map(({ kind, amount }) => (kind === 'deposit' ? amount : -amount)));

/** The next day to close, or null when every day before today is done. */
export function nextDayToClose(state: DayCloseState, today: string): string | null {
  if (state.closedThrough === null) return null;
  const earliest = addDays(today, -MAX_DAYS_BACK);
  const next = addDays(state.closedThrough, 1);
  const date = next < earliest ? earliest : next;
  return date < today ? date : null;
}

export interface DayInput {
  readonly date: string;
  /** Balances of now; what happened after `date` is taken out again. */
  readonly cashVnd: number;
  readonly unpaidVnd: number;
  readonly transactions: readonly Transaction[];
  readonly movements: readonly SavingsMovementResponse[];
  readonly plans: readonly PlannedEntry[];
  readonly goal: Pick<GoalResponse, 'target_amount' | 'allocated_amount' | 'deadline' | 'created_at'> | null;
  /** The student's own limit for that day; null follows the budget. */
  readonly ownLimitVnd: number | null;
}

export interface ClosedDay extends DayResult {
  readonly limitVnd: number;
}

/** Works out what one finished day left over and how much of it belongs in the jar. */
export function closeDay(input: DayInput): ClosedDay {
  const { date, goal, movements, plans, transactions } = input;
  const savedNow = goal?.allocated_amount ?? 0;
  const later = transactions.filter((tx) => tx.date > date);
  const cashThen = input.cashVnd - sum(later.map((tx) => (isIncomeTransaction(tx) ? tx.amount : -tx.amount)));
  const savedThen = savedNow - movedVnd(movements.filter((item) => item.date > date));
  const savedThatDay = movedVnd(movements.filter((item) => item.date === date));
  const spentVnd = sum(
    transactions.filter((tx) => tx.date === date && isDailyExpense(tx)).map(({ amount }) => amount)
  );

  const freeThen = cashThen - unpaidBillsVnd(plans, date) - savedThen;
  const limitVnd =
    input.ownLimitVnd ??
    computeDailyAllowance({
      cash: freeThen, protectedFunds: 0, spentToday: spentVnd, daysRemaining: daysLeftInFinancialMonth(date, paydayOf(plans)),
    });
  // Money spent on later days, before the app was opened again, cannot be saved any more.
  const freeNow = input.cashVnd - input.unpaidVnd - savedNow;
  const leftVnd = Math.min(limitVnd - spentVnd, freeThen, freeNow);

  // A goal does not ask for savings on the days before it was set.
  const hasGoal = goal !== null && vietnamDateOf(new Date(goal.created_at)) <= date;
  const need = hasGoal
    ? recommendSavings({
        targetVnd: goal.target_amount, savedVnd: Math.max(0, savedThen - savedThatDay), today: date, deadline: goal.deadline,
      })
    : null;
  const targetVnd = need?.dailyVnd ?? 0;
  const result = (status: DayStatus, amountVnd: number): ClosedDay => ({ date, status, amountVnd, targetVnd, limitVnd });
  if (targetVnd === 0) return result('no_goal', 0);
  const missingVnd = Math.max(0, targetVnd - Math.max(0, savedThatDay));
  if (leftVnd >= missingVnd) return result('saved', missingVnd);
  return leftVnd > 0 ? result('short', leftVnd) : result('none', 0);
}

export function recordClosedDay(state: DayCloseState, { limitVnd, ...day }: ClosedDay): DayCloseState {
  const limits = Object.fromEntries(Object.entries({ ...state.limits, [day.date]: limitVnd }).sort().slice(-MAX_LIMITS));
  // Without the automatic saving nothing was done for the student, so there is nothing to tell.
  const isTold = state.autoSave === true && day.status !== 'no_goal';
  return {
    ...state, limits, closedThrough: day.date,
    unseen: isTold ? [...state.unseen, day] : state.unseen,
    pending: isTold && day.status === 'short' ? [...state.pending, day] : state.pending,
  };
}
