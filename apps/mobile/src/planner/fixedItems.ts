import { type FinancialMonth, financialMonthOf } from '../budget/financialMonth';
import { addDays } from '../savings/goal';
import type { LocalLedgerSnapshot } from '../context/LedgerContext';
import type { CategoryId, TransactionKind } from '../types/transaction';
import { occurrencesBetween } from './engine';
import { type PlannedEntry, type PlannedOccurrence, type PlannerData } from './types';

/** Monthly pay or a monthly bill: a planned entry that comes back on the same day of every month. */
export type FixedItem = PlannedEntry & { readonly monthDay: number };

export interface FixedItemDraft {
  readonly title: string;
  readonly kind: TransactionKind;
  readonly amountVnd: number;
  readonly monthDay: number;
  readonly categoryId?: CategoryId;
}

/** There is one monthly pay, and its day starts the financial month. */
export const SALARY_ID = 'fixed-salary';
export const SALARY_TITLE = 'Lương tháng';
const DEFAULT_PAYDAY = 1;
const LAST_DAY = '2099-12-31';

export const isFixedItem = (plan: PlannedEntry): plan is FixedItem => plan.monthDay !== undefined;
export const fixedItemsOf = (plans: readonly PlannedEntry[]): FixedItem[] => plans.filter(isFixedItem);
export const salaryOf = (plans: readonly PlannedEntry[]): FixedItem | null =>
  fixedItemsOf(plans).find(({ id }) => id === SALARY_ID) ?? null;
/** Without a monthly pay the financial month is the calendar month. */
export const paydayOf = (plans: readonly PlannedEntry[]): number => salaryOf(plans)?.monthDay ?? DEFAULT_PAYDAY;

export function newFixedItem(id: string, draft: FixedItemDraft, startDate: string): FixedItem {
  return {
    id, title: draft.title, kind: draft.kind, amountVnd: draft.amountVnd, monthDay: draft.monthDay,
    categoryId: draft.kind === 'income' ? 'other' : (draft.categoryId ?? 'bills'),
    // Without weekdays an earlier app version writes nothing, instead of the rent on every single day.
    startDate, endDate: LAST_DAY, weekdays: [], source: 'user', skippedDates: [], postedDates: [],
    // The student typed this amount as their own pay or rent, so it needs no second question every month.
    largeAmountConfirmed: true,
  };
}

/** A bill that was already paid in this financial month is not due again in it after its day changes. */
export function changeFixedItem(item: FixedItem, draft: FixedItemDraft, today: string, payday: number): FixedItem {
  const cycle = financialMonthOf(today, payday);
  const changed: FixedItem = {
    ...item, title: draft.title, amountVnd: draft.amountVnd, monthDay: draft.monthDay,
    categoryId: item.kind === 'income' ? 'other' : (draft.categoryId ?? item.categoryId),
  };
  const isPaid = item.postedDates.some((date) => date >= cycle.start && date <= cycle.end);
  if (item.kind === 'income' || !isPaid || item.monthDay === draft.monthDay) return changed;
  const dueAgain = occurrencesBetween([changed], cycle.start, cycle.end).map(({ date }) => date);
  return { ...changed, skippedDates: [...new Set([...item.skippedDates, ...dueAgain])] };
}

/** Bills of the financial month that were still to be paid at the end of `date`. */
export function unpaidBillsOn(plans: readonly PlannedEntry[], date: string): PlannedOccurrence[] {
  const { start, end } = financialMonthOf(date, paydayOf(plans));
  return occurrencesBetween(fixedItemsOf(plans).filter(({ kind }) => kind === 'expense'), start, end, { includePosted: true })
    .filter((due) => !due.plan.postedDates.includes(due.date) || due.date > date);
}

export const unpaidBillsVnd = (plans: readonly PlannedEntry[], date: string): number =>
  unpaidBillsOn(plans, date).reduce((sum, { plan }) => sum + plan.amountVnd, 0);

/** Pay and bills of a cycle that are not in the ledger yet. */
export const upcomingFixedVnd = (plans: readonly PlannedEntry[], cycle: FinancialMonth, kind: TransactionKind): number =>
  occurrencesBetween(fixedItemsOf(plans).filter((item) => item.kind === kind), cycle.start, cycle.end)
    .reduce((sum, { plan }) => sum + plan.amountVnd, 0);

/** The bills of the setup wizard, keeping what is known about those that already existed. */
export function replaceBills(
  plans: readonly PlannedEntry[],
  bills: readonly { readonly id: string; readonly title: string; readonly amountVnd: number; readonly dueDay?: number }[],
  today: string
): PlannedEntry[] {
  const payday = paydayOf(plans);
  const { start } = financialMonthOf(today, payday);
  const others = plans.filter((plan) => !isFixedItem(plan) || plan.kind === 'income');
  return [
    ...others,
    ...bills.map(({ id, title, amountVnd, dueDay }) => {
      const draft: FixedItemDraft = { title: title.slice(0, 60), kind: 'expense', amountVnd, monthDay: dueDay ?? 1 };
      const existing = fixedItemsOf(plans).find((item) => item.id === id);
      return existing ? changeFixedItem(existing, draft, today, payday) : newFixedItem(id, draft, start);
    }),
  ];
}

/** Turns the monthly costs saved by earlier versions into bills with a day of their own. */
export function withFixedItems(planner: PlannerData, ledger: LocalLedgerSnapshot | null, today: string): PlannerData {
  if (planner.hasFixedItems || !ledger) return planner;
  const bills = ledger.onboardingProfile?.commitments ?? [];
  const billsVnd = bills.reduce((sum, { amountVnd }) => sum + amountVnd, 0);
  // The sum is still protected but nobody knows what it is for, so it stays as it was.
  if (billsVnd !== ledger.unpaidCommitments) return planner;
  return { ...planner, hasFixedItems: true, plans: replaceBills(planner.plans, bills, today) };
}

export function nextFixedDate(item: FixedItem, today: string): string | null {
  return occurrencesBetween([item], today, addDays(today, 62))[0]?.date ?? null;
}
