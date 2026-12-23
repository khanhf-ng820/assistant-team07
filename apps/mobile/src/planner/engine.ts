import { dateOfMonthDay } from '../budget/financialMonth';
import { addDays, parseLocalDate } from '../savings/goal';
import { isDailyExpense, parseIsoDate, type Transaction } from '../types/transaction';
import {
  type Habit,
  type HabitSuggestionItem,
  type PartOfDay,
  type PlannedEntry,
  type PlannedOccurrence,
  type PlannerData,
  type Weekday,
} from './types';
import { foldVietnamese, sortWeekdays, weekdayOf } from './vietnamese';

export const ANALYSIS_INTERVAL_MS = 60 * 60 * 1000;
const HISTORY_WEEKS = 4;
const MIN_HITS = 2;
const HIT_RATIO = 0.75;
const MISSED_BEFORE_PAUSE = 3;

export function habitKey(title: string): string {
  return foldVietnamese(title).replace(/[^a-z0-9]+/g, ' ').trim();
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/** One price when it is stable, otherwise null so the app asks instead of guessing. */
export function resolveHabitAmount(amounts: readonly number[]): number | null {
  if (amounts.length === 0) return null;
  const counts = new Map<number, number>();
  amounts.forEach((amount) => counts.set(amount, (counts.get(amount) ?? 0) + 1));
  const [mode, count] = [...counts].sort((a, b) => b[1] - a[1])[0];
  if (count / amounts.length >= 0.6) return mode;
  const middle = median(amounts);
  const stable = amounts.every((amount) => Math.abs(amount - middle) <= middle * 0.2);
  return stable ? Math.round(middle / 1_000) * 1_000 : null;
}

function resolvePartOfDay(transactions: readonly Transaction[]): PartOfDay | null {
  const hours = transactions
    .map((tx) => Number(tx.time.slice(0, 2)))
    .filter((hour) => Number.isInteger(hour));
  if (hours.length === 0) return null;
  const hour = median(hours);
  return hour < 11 ? 'morning' : hour < 14 ? 'noon' : hour < 18 ? 'afternoon' : 'evening';
}

interface Observation {
  readonly key: string;
  readonly title: string;
  readonly weekdays: Weekday[];
  readonly transactions: Transaction[];
}

/** Weekdays on which an expense with the same note repeats across the last four weeks. */
export function observeRoutines(transactions: readonly Transaction[], today: string): Observation[] {
  const firstDay = addDays(today, -HISTORY_WEEKS * 7);
  const recent = transactions.filter(
    (tx) => isDailyExpense(tx) && tx.date >= firstDay && tx.date < today && habitKey(tx.note).length > 1
  );
  if (recent.length === 0) return [];
  const ledgerStart = recent.reduce((first, tx) => (tx.date < first ? tx.date : first), today);

  const groups = new Map<string, Transaction[]>();
  recent.forEach((tx) => {
    const key = habitKey(tx.note);
    groups.set(key, [...(groups.get(key) ?? []), tx]);
  });

  return [...groups].flatMap(([key, group]) => {
    const dates = new Set(group.map((tx) => tx.date));
    const weekdays: Weekday[] = [];
    for (let day = 0; day < 7; day += 1) {
      let seen = 0;
      let hits = 0;
      for (let date = addDays(today, -1); date >= ledgerStart; date = addDays(date, -1)) {
        if (weekdayOf(date) !== day) continue;
        seen += 1;
        if (dates.has(date)) hits += 1;
      }
      if (hits >= MIN_HITS && hits / seen >= HIT_RATIO) weekdays.push(day as Weekday);
    }
    if (weekdays.length === 0) return [];
    // One missed Sunday in four weeks should not split a daily routine.
    const resolved = weekdays.length >= 6 ? ([0, 1, 2, 3, 4, 5, 6] as Weekday[]) : weekdays;
    const newest = group.reduce((latest, tx) => (tx.date > latest.date ? tx : latest));
    return [{ key, title: newest.note, weekdays: sortWeekdays(resolved), transactions: group }];
  });
}

function missedInARow(habit: Habit, transactions: readonly Transaction[], today: string): number {
  const key = habitKey(habit.title);
  const dates = new Set(transactions.filter((tx) => habitKey(tx.note) === key).map((tx) => tx.date));
  let missed = 0;
  for (let back = 1; back <= HISTORY_WEEKS * 7; back += 1) {
    const date = addDays(today, -back);
    if (!habit.weekdays.includes(weekdayOf(date))) continue;
    if (dates.has(date)) return missed;
    missed += 1;
  }
  return missed;
}

export interface AnalysisResult {
  readonly data: PlannerData;
  readonly added: readonly Habit[];
  readonly paused: readonly Habit[];
}

/**
 * Hourly pass over the ledger: adds routines that became regular, refreshes the price and days of
 * learned habits, and pauses learned habits that stopped. Habits the student wrote are never changed.
 */
export function analyzeHabits(
  data: PlannerData,
  transactions: readonly Transaction[],
  today: string,
  nowIso: string
): AnalysisResult {
  const observed = new Map(observeRoutines(transactions, today).map((item) => [item.key, item]));
  const added: Habit[] = [];
  const paused: Habit[] = [];

  const habits = data.habits.map((habit): Habit => {
    if (habit.source !== 'learned') return habit;
    const routine = observed.get(habitKey(habit.title));
    if (routine) {
      const next: Habit = {
        ...habit,
        amountVnd: resolveHabitAmount(routine.transactions.map((tx) => tx.amount)),
        weekdays: routine.weekdays,
        partOfDay: resolvePartOfDay(routine.transactions),
        status: 'active',
      };
      const unchanged =
        next.amountVnd === habit.amountVnd && next.partOfDay === habit.partOfDay &&
        next.status === habit.status && next.weekdays.join() === habit.weekdays.join();
      return unchanged ? habit : { ...next, updatedAt: nowIso };
    }
    if (habit.status === 'active' && missedInARow(habit, transactions, today) >= MISSED_BEFORE_PAUSE) {
      const next: Habit = { ...habit, status: 'paused', updatedAt: nowIso };
      paused.push(next);
      return next;
    }
    return habit;
  });

  const known = new Set([...habits.map((habit) => habitKey(habit.title)), ...data.forgottenKeys]);
  observed.forEach((routine, key) => {
    if (known.has(key)) return;
    added.push({
      id: `habit-${key.replace(/ /g, '-')}`,
      title: routine.title,
      categoryId: routine.transactions[0].categoryId,
      amountVnd: resolveHabitAmount(routine.transactions.map((tx) => tx.amount)),
      weekdays: routine.weekdays,
      partOfDay: resolvePartOfDay(routine.transactions),
      source: 'learned',
      status: 'active',
      updatedAt: nowIso,
    });
  });

  return { data: { ...data, habits: [...habits, ...added], lastAnalyzedAt: nowIso }, added, paused };
}

export function isAnalysisDue(lastAnalyzedAt: string | null, now: number): boolean {
  const last = lastAnalyzedAt ? Date.parse(lastAnalyzedAt) : Number.NaN;
  // A clock moved backwards must not postpone analysis forever.
  return !Number.isFinite(last) || now - last >= ANALYSIS_INTERVAL_MS || last > now;
}

export function isPlannedOn(plan: PlannedEntry, date: string): boolean {
  if (date < plan.startDate || date > plan.endDate || plan.skippedDates.includes(date)) return false;
  if (plan.monthDay === undefined) return plan.weekdays.includes(weekdayOf(date));
  const { year, month } = parseIsoDate(date);
  return dateOfMonthDay(year, month, plan.monthDay) === date;
}

export function occurrencesBetween(
  plans: readonly PlannedEntry[],
  from: string,
  to: string,
  options: { includePosted?: boolean } = {}
): PlannedOccurrence[] {
  const result: PlannedOccurrence[] = [];
  plans.forEach((plan) => {
    const last = plan.endDate < to ? plan.endDate : to;
    for (let date = plan.startDate > from ? plan.startDate : from; date <= last; date = addDays(date, 1)) {
      if (isPlannedOn(plan, date) && (options.includePosted || !plan.postedDates.includes(date))) {
        result.push({ plan, date });
      }
    }
  });
  return result.sort((a, b) => a.date.localeCompare(b.date));
}

export function countOccurrences(plan: Pick<PlannedEntry, 'startDate' | 'endDate' | 'weekdays'>): number {
  const start = parseLocalDate(plan.startDate);
  const end = parseLocalDate(plan.endDate);
  if (start === null || end === null || end < start) return 0;
  let count = 0;
  for (let day = start; day <= end; day += 1) {
    if (plan.weekdays.includes(new Date(day * 86_400_000).getUTCDay() as Weekday)) count += 1;
  }
  return count;
}

export interface SuggestionContext {
  readonly today: string;
  readonly transactions: readonly Transaction[];
  readonly dailyBudgetVnd: number;
  readonly remainingTodayVnd: number;
}

/** A careful cap for an outing with an unknown price: half a day's budget, never above what is left. */
export function suggestUnknownAmount(dailyBudgetVnd: number, remainingVnd: number): number {
  const cap = Math.min(Math.max(0, dailyBudgetVnd) * 0.5, Math.max(0, remainingVnd));
  return Math.max(5_000, Math.floor(cap / 5_000) * 5_000);
}

export function buildSuggestions(data: PlannerData, context: SuggestionContext): HabitSuggestionItem[] {
  const tomorrow = addDays(context.today, 1);
  const resolved = new Set(data.resolvedSuggestions);
  const suggestionFor = (habit: Habit, date: string): HabitSuggestionItem | null => {
    const id = `${habit.id}:${date}`;
    const key = habitKey(habit.title);
    if (
      habit.status !== 'active' || !habit.weekdays.includes(weekdayOf(date)) || resolved.has(id) ||
      context.transactions.some((tx) => tx.date === date && habitKey(tx.note) === key) ||
      data.plans.some((plan) => habitKey(plan.title) === key && isPlannedOn(plan, date))
    ) {
      return null;
    }
    const isToday = date === context.today;
    return {
      id,
      habit,
      date,
      when: isToday ? 'today' : 'tomorrow',
      needsAmount: habit.amountVnd === null,
      suggestedVnd:
        habit.amountVnd ??
        suggestUnknownAmount(
          context.dailyBudgetVnd,
          isToday ? context.remainingTodayVnd : context.dailyBudgetVnd
        ),
    };
  };
  const isItem = (item: HabitSuggestionItem | null): item is HabitSuggestionItem => item !== null;
  const todayItems = data.habits.map((habit) => suggestionFor(habit, context.today)).filter(isItem);
  // Weekly habits get a day's notice so there is time to set money aside; daily ones do not need it.
  const tomorrowItems = data.habits
    .filter((habit) => habit.weekdays.length <= 2)
    .map((habit) => suggestionFor(habit, tomorrow))
    .filter(isItem);
  return [...todayItems, ...tomorrowItems];
}
