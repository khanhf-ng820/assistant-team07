import type { LocalLedgerSnapshot } from '../context/LedgerContext';
import { EMPTY_PLANNER_DATA, type PlannerData } from '../planner/types';
import type { StudentProfileData } from '../profile/studentProfile';
import { type DayCloseState, EMPTY_DAY_CLOSE } from '../savings/dayClose';
import { parseLocalDate } from '../savings/goal';
import { CATEGORIES } from '../types/transaction';

export interface SessionDocument {
  readonly version: 1;
  readonly profile: StudentProfileData | null;
  /** False after a sign-out, so the setup page is shown again on the next entry. */
  readonly signedIn: boolean;
  readonly dailySpendTargetVnd: number | null;
  /** Limits for single days (YYYY-MM-DD). Missing in documents saved by earlier versions, as is the bubble. */
  readonly dayLimits?: Readonly<Record<string, number>>;
  readonly assistantBubble?: AssistantBubbleSettings;
  readonly dayClose?: DayCloseState;
}

export interface AssistantBubbleSettings {
  readonly visible: boolean;
  readonly side: 'left' | 'right';
  /** Distance from the top of the free area, from 0 to 1, so it fits every screen height. */
  readonly offset: number;
}

export const DEFAULT_ASSISTANT_BUBBLE: AssistantBubbleSettings = { visible: true, side: 'right', offset: 0.96 };

export { EMPTY_DAY_CLOSE };

export const EMPTY_SESSION: SessionDocument = {
  version: 1, profile: null, signedIn: false, dailySpendTargetVnd: null,
};

type Check = (value: unknown) => boolean;

const isString: Check = (value) => typeof value === 'string';
const isNumber: Check = (value) => typeof value === 'number' && Number.isFinite(value);
const isBoolean: Check = (value) => typeof value === 'boolean';
const isDate: Check = (value) => typeof value === 'string' && parseLocalDate(value) !== null;
const isCategory: Check = (value) => typeof value === 'string' && Object.hasOwn(CATEGORIES, value);
const isWeekday: Check = (value) => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 6;
const isMonthDay: Check = (value) => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 31;
const oneOf = (...options: unknown[]): Check => (value) => options.includes(value);
const nullable = (check: Check): Check => (value) => value === null || check(value);
const optional = (check: Check): Check => (value) => value === undefined || check(value);
const listOf = (check: Check): Check => (value) => Array.isArray(value) && value.every(check);
const shape = (fields: Readonly<Record<string, Check>>): Check => (value) =>
  typeof value === 'object' && value !== null &&
  Object.entries(fields).every(([name, check]) => check((value as Record<string, unknown>)[name]));

const isProfile = shape({
  fullName: isString, schoolSubtitle: isString, birthDate: isString, occupation: isString,
  monthlyIncomeVnd: isNumber, primaryIncomeSource: isString,
});
const isAmountByDate: Check = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value) &&
  Object.entries(value).every(([date, amount]) => isDate(date) && isNumber(amount));
const isDayResult = shape({
  date: isDate, status: oneOf('saved', 'short', 'none', 'no_goal'), amountVnd: isNumber, targetVnd: isNumber,
});
const isSession = shape({
  version: oneOf(1), profile: nullable(isProfile), signedIn: isBoolean, dailySpendTargetVnd: nullable(isNumber),
  dayLimits: optional(isAmountByDate),
  assistantBubble: optional(shape({ visible: isBoolean, side: oneOf('left', 'right'), offset: isNumber })),
  dayClose: optional(
    shape({
      autoSave: nullable(isBoolean), closedThrough: nullable(isDate), limits: isAmountByDate,
      unseen: listOf(isDayResult), pending: listOf(isDayResult),
    })
  ),
});

const isKind = oneOf('expense', 'income');
const isTransaction = shape({
  id: isString, amount: isNumber, kind: optional(isKind), categoryId: isCategory, date: isDate, note: isString,
  time: isString, createdAt: isString, fixed: optional(isBoolean),
});
const isLedger = shape({
  version: oneOf(1),
  transactions: listOf(isTransaction),
  balanceBeforeRecordedExpenses: isNumber,
  activeGoal: nullable(shape({ id: isString, title: isString, target_amount: isNumber, allocated_amount: isNumber, deadline: isDate })),
  unpaidCommitments: isNumber,
  savingsReserved: isNumber,
  onboardingProfile: nullable(
    shape({
      monthlyAllowanceVnd: isNumber,
      commitments: listOf(shape({ id: isString, title: isString, amountVnd: isNumber })),
      goal: shape({ title: isString, targetVnd: isNumber, deadline: isString }),
      completedAt: isString,
    })
  ),
  savingsMovements: optional(
    listOf(
      shape({
        id: isString, kind: oneOf('deposit', 'withdrawal'), amount: isNumber, reason: nullable(isString),
        balance_after: isNumber, goal_title: isString, date: isDate, created_at: isString,
      })
    )
  ),
});

const isPlanner = shape({
  version: oneOf(1),
  habits: listOf(
    shape({
      id: isString, title: isString, categoryId: isCategory, amountVnd: nullable(isNumber), weekdays: listOf(isWeekday),
      partOfDay: nullable(oneOf('morning', 'noon', 'afternoon', 'evening')), source: oneOf('learned', 'user', 'chat'),
      status: oneOf('active', 'paused'), updatedAt: isString,
    })
  ),
  plans: listOf(
    shape({
      id: isString, title: isString, kind: isKind, categoryId: isCategory, amountVnd: isNumber, startDate: isDate,
      endDate: isDate, weekdays: listOf(isWeekday), monthDay: optional(isMonthDay), source: oneOf('user', 'chat', 'voice', 'habit'),
      skippedDates: listOf(isDate), postedDates: listOf(isDate), largeAmountConfirmed: optional(isBoolean),
    })
  ),
  forgottenKeys: listOf(isString),
  resolvedSuggestions: listOf(isString),
  lastAnalyzedAt: nullable(isString),
  hasFixedItems: optional(isBoolean),
});

/**
 * A missing document is a new account. One that cannot be understood is an error, never an empty
 * account: treating it as empty would overwrite what the student saved.
 */
function readDocument<T>(value: unknown, isValid: Check, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (isValid(value)) return value as T;
  throw new Error('Unsupported stored document');
}

export const readSessionDocument = (value: unknown): SessionDocument => readDocument(value, isSession, EMPTY_SESSION);
export const readLedgerDocument = (value: unknown): LocalLedgerSnapshot | null =>
  readDocument<LocalLedgerSnapshot | null>(value, isLedger, null);
export const readPlannerDocument = (value: unknown): PlannerData => readDocument(value, isPlanner, EMPTY_PLANNER_DATA);
