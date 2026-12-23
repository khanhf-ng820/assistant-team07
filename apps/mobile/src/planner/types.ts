import type { CategoryId, TransactionKind } from '../types/transaction';

/** Outcome of a change the student asked for. */
export type WriteResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly error: string;
      readonly code?: string;
      /** The server wants the student to confirm this unusually large amount once more. */
      readonly needsLargeConfirmation?: boolean;
    };

export type PartOfDay = 'morning' | 'noon' | 'afternoon' | 'evening';

/** JavaScript weekday numbers: 0 = Chủ nhật ... 6 = Thứ bảy. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export const ALL_WEEKDAYS: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 0];

export interface Habit {
  readonly id: string;
  readonly title: string;
  readonly categoryId: CategoryId;
  /** null when the habit is known but its price is not. */
  readonly amountVnd: number | null;
  readonly weekdays: readonly Weekday[];
  readonly partOfDay: PartOfDay | null;
  readonly source: 'learned' | 'user' | 'chat';
  readonly status: 'active' | 'paused';
  readonly updatedAt: string;
}

export type HabitDraft = Pick<
  Habit,
  'title' | 'categoryId' | 'amountVnd' | 'weekdays' | 'partOfDay'
>;

export interface PlannedEntry {
  readonly id: string;
  readonly title: string;
  readonly kind: TransactionKind;
  readonly categoryId: CategoryId;
  readonly amountVnd: number;
  readonly startDate: string;
  readonly endDate: string;
  readonly weekdays: readonly Weekday[];
  /** Day of the month (1-31) of monthly pay or a monthly bill; `weekdays` does not apply then. */
  readonly monthDay?: number;
  readonly source: 'user' | 'chat' | 'voice' | 'habit';
  /** Dates the user removed from the series. */
  readonly skippedDates: readonly string[];
  /** Dates already written to the ledger; never posted twice. */
  readonly postedDates: readonly string[];
  /** The student confirmed that this unusually large amount is right. */
  readonly largeAmountConfirmed?: boolean;
}

export type PlanDraft = Pick<
  PlannedEntry,
  'title' | 'kind' | 'categoryId' | 'amountVnd' | 'startDate' | 'endDate' | 'weekdays'
>;

export interface PlannedOccurrence {
  readonly plan: PlannedEntry;
  readonly date: string;
}

export interface HabitSuggestionItem {
  /** `${habitId}:${date}` */
  readonly id: string;
  readonly habit: Habit;
  readonly date: string;
  readonly when: 'today' | 'tomorrow';
  /** Known price, or a goal-aware amount to start from when the price is unknown. */
  readonly suggestedVnd: number;
  readonly needsAmount: boolean;
}

export interface PlannerData {
  readonly version: 1;
  readonly habits: readonly Habit[];
  readonly plans: readonly PlannedEntry[];
  /** Learned habits the user deleted; analysis must not bring them back. */
  readonly forgottenKeys: readonly string[];
  /** Suggestion ids the user confirmed or declined. */
  readonly resolvedSuggestions: readonly string[];
  readonly lastAnalyzedAt: string | null;
  /** The plans hold every monthly bill. Until then the ledger keeps the sum saved by earlier versions. */
  readonly hasFixedItems?: boolean;
}

export const EMPTY_PLANNER_DATA: PlannerData = {
  version: 1,
  habits: [],
  plans: [],
  forgottenKeys: [],
  resolvedSuggestions: [],
  lastAnalyzedAt: null,
};
