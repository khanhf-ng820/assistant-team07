import { foldVietnamese } from '../planner/vietnamese';
import { addDays, vietnamDateOf } from '../savings/goal';
import { isDailyExpense, type Transaction } from '../types/transaction';
import { type CoachDocument, type CoachEntry, MEAL_LABELS, type MealId, type MealWindow, type UsageTopic } from './types';

const HISTORY_DAYS = 28;
const LARGE_HISTORY_DAYS = 60;
const MIN_LARGE_SAMPLES = 5;
const MIN_LARGE_VND = 100_000;
const MIN_MEAL_DAYS = 3;
const MIN_REVIEW_DAYS = 5;
const DAYS_AHEAD = 7;
const HISTORY_ENTRIES = 40;
/** Kept apart, so daily reminders never push out the digest of a week, month or year. */
const HISTORY_DIGESTS = 80;
const WEEK_MS = 7 * 86_400_000;
export const MAX_USAGE_REMINDERS_PER_WEEK = 2;

export type DigestPeriod = 'week' | 'month' | 'year';

/** Hours in which food counts as each meal while the student's own window is still unknown. */
const MEAL_BANDS: Record<MealId, readonly [number, number]> = {
  breakfast: [5 * 60, 10 * 60],
  lunch: [10 * 60 + 30, 14 * 60 + 30],
  dinner: [16 * 60 + 30, 21 * 60 + 30],
};
const MEAL_WORDS: Record<MealId, RegExp> = {
  breakfast: /\b(an sang|bua sang|diem tam)\b/,
  lunch: /\b(trua)\b/,
  dinner: /\b(an toi|bua toi|an chieu|bua chieu|com toi|com chieu)\b/,
};
const SNACK_WORDS = /\b(ca phe|cafe|coffee|tra sua|tra da|tra dao|nuoc|sinh to|banh keo|an vat|kem|snack)\b/;

export function toMinutes(time: string): number {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
}

export function toTime(minutes: number): string {
  const safe = Math.min(24 * 60 - 1, Math.max(0, Math.round(minutes)));
  return `${String(Math.floor(safe / 60)).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}`;
}

/** The moment of a Vietnamese clock time. */
export function momentAt(date: string, time: string): Date {
  return new Date(`${date}T${time}:00+07:00`);
}

function percentile(values: readonly number[], share: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))];
}

export function expensesOn(transactions: readonly Transaction[], date: string): Transaction[] {
  return transactions.filter((tx) => tx.date === date && isDailyExpense(tx));
}

/** The amount from which a payment is unusual for this student; null while there is too little history. */
export function largeAmountThreshold(transactions: readonly Transaction[], today: string): number | null {
  const first = addDays(today, -LARGE_HISTORY_DAYS);
  const amounts = transactions
    .filter((tx) => isDailyExpense(tx) && tx.date >= first && tx.date <= today)
    .map((tx) => tx.amount);
  if (amounts.length < MIN_LARGE_SAMPLES) return null;
  return Math.max(MIN_LARGE_VND, percentile(amounts, 0.5) * 3, percentile(amounts, 0.9));
}

function isMainMeal(tx: Transaction): boolean {
  return tx.categoryId === 'food' && !SNACK_WORDS.test(foldVietnamese(tx.note));
}

/** An expense entered on a later day says nothing about the time it was paid. */
function hasReliableTime(tx: Transaction): boolean {
  const recorded = new Date(tx.createdAt);
  return !Number.isNaN(recorded.getTime()) && vietnamDateOf(recorded) === tx.date;
}

/** Learns when the student usually pays for each meal. Windows they edited stay as they are. */
export function learnMealWindows(
  windows: readonly MealWindow[],
  transactions: readonly Transaction[],
  today: string
): readonly MealWindow[] {
  const first = addDays(today, -HISTORY_DAYS);
  const meals = transactions.filter(
    (tx) => isDailyExpense(tx) && isMainMeal(tx) && tx.date >= first && tx.date < today && hasReliableTime(tx)
  );
  let changed = false;
  const next = windows.map((window): MealWindow => {
    if (window.source === 'user') return window;
    const [from, to] = MEAL_BANDS[window.meal];
    const hits = meals.filter((tx) => toMinutes(tx.time) >= from && toMinutes(tx.time) <= to);
    if (new Set(hits.map((tx) => tx.date)).size < MIN_MEAL_DAYS) return window;
    const times = hits.map((tx) => toMinutes(tx.time));
    const start = Math.floor(percentile(times, 0.1) / 15) * 15;
    const end = Math.max(start + 30, Math.ceil(percentile(times, 0.9) / 15) * 15);
    const learned: MealWindow = { ...window, start: toTime(start), end: toTime(end), enabled: true, source: 'learned' };
    if (JSON.stringify(learned) === JSON.stringify(window)) return window;
    changed = true;
    return learned;
  });
  return changed ? next : windows;
}

/** The clear cases only; AI judges the expenses these rules do not recognise. */
export function hasMeal(expenses: readonly Transaction[], window: MealWindow): boolean {
  return expenses.some((tx) => {
    const note = foldVietnamese(tx.note);
    if (MEAL_WORDS[window.meal].test(note)) return true;
    const namesAnotherMeal = (Object.keys(MEAL_WORDS) as MealId[]).some((meal) => MEAL_WORDS[meal].test(note));
    const minute = toMinutes(tx.time);
    return !namesAnotherMeal && isMainMeal(tx) && minute >= toMinutes(window.start) - 60 && minute <= toMinutes(window.end) + 60;
  });
}

export function missingMeals(expenses: readonly Transaction[], windows: readonly MealWindow[]): MealWindow[] {
  return windows.filter((window) => window.enabled && !hasMeal(expenses, window));
}

/** Fixed rules for 21:00, used when AI cannot answer. Null when the day looks complete. */
export function reviewDay(
  transactions: readonly Transaction[],
  today: string,
  windows: readonly MealWindow[]
): { readonly title: string; readonly body: string } | null {
  const expenses = expensesOn(transactions, today);
  const body = 'Mở CARENTA kiểm tra lại và ghi thêm khoản còn thiếu nhé.';
  if (expenses.length === 0) return { title: 'Hôm nay CARENTA chưa thấy khoản chi nào', body };
  const totals = new Map<string, number>();
  const first = addDays(today, -HISTORY_DAYS);
  for (const tx of transactions) {
    if (isDailyExpense(tx) && tx.date >= first && tx.date < today) totals.set(tx.date, (totals.get(tx.date) ?? 0) + tx.amount);
  }
  const missing = missingMeals(expenses, windows);
  if (missing.length > 0) {
    return { title: `Hôm nay chưa thấy ${missing.map(({ meal }) => MEAL_LABELS[meal].toLowerCase()).join(', ')}`, body };
  }
  if (totals.size < MIN_REVIEW_DAYS) return null;
  const usual = percentile([...totals.values()], 0.5);
  const spent = expenses.reduce((sum, tx) => sum + tx.amount, 0);
  if (spent < usual * 0.4) return { title: 'Hôm nay bạn ghi ít hơn hẳn mọi ngày', body };
  if (spent > usual * 2.5) return { title: 'Chi tiêu hôm nay khác hẳn mọi ngày', body: 'Mở CARENTA xem lại các khoản đã ghi có đúng không nhé.' };
  return null;
}

export const PERIOD_LABELS: Record<DigestPeriod, string> = { week: 'tuần', month: 'tháng', year: 'năm' };

function weekEnd(date: string): string {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, (7 - day) % 7);
}

function monthEnd(date: string): string {
  const [year, month] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

/** Next digests. When two periods end on the same evening only the longer one is sent. */
export function nextDigests(today: string): { readonly period: DigestPeriod; readonly end: string }[] {
  const byEnd = new Map<string, DigestPeriod>();
  byEnd.set(weekEnd(today), 'week');
  byEnd.set(monthEnd(today), 'month');
  byEnd.set(`${today.slice(0, 4)}-12-31`, 'year');
  return [...byEnd].map(([end, period]) => ({ period, end }));
}

export function digestId(period: DigestPeriod, end: string): string {
  return `digest-${period}-${end}`;
}

export function genericDigest(period: DigestPeriod): { readonly title: string; readonly body: string } {
  return {
    title: `Thống kê ${PERIOD_LABELS[period]} đã sẵn sàng`,
    body: `Mở CARENTA để AI nhận xét chi tiêu ${PERIOD_LABELS[period]} này của bạn.`,
  };
}

/** Changes whenever the expenses AI would read change. */
export function fingerprint(expenses: readonly Transaction[], extra = ''): string {
  let hash = 5381;
  const text = `${expenses.map((tx) => `${tx.id}|${tx.amount}|${tx.categoryId}|${tx.note}|${tx.time}`).sort().join(';')}#${extra}`;
  for (let index = 0; index < text.length; index += 1) hash = ((hash * 33) ^ text.charCodeAt(index)) >>> 0;
  return `${expenses.length}-${hash.toString(36)}`;
}

/** Scenarios reminded within a week; null when the weekly number of reminders is used up. */
export function recentUsageTopics(usageSent: CoachDocument['usageSent'], now: Date): UsageTopic[] | null {
  const recent = (Object.entries(usageSent) as [UsageTopic, string][])
    .filter(([, at]) => now.getTime() - new Date(at).getTime() < WEEK_MS)
    .map(([topic]) => topic);
  return recent.length >= MAX_USAGE_REMINDERS_PER_WEEK ? null : recent;
}

export const mealReminderAt = (date: string, window: MealWindow): Date =>
  new Date(momentAt(date, window.end).getTime() + 15 * 60_000);
export const REVIEW_TIME = '21:00';
export const DIGEST_TIME = '20:30';
export const USAGE_TIME = '19:30';

/**
 * Every reminder of the coming week, for the case that the app is not opened again: a day without
 * the app has no new expenses. Today follows what is recorded, and is planned again on each change.
 */
export function planEntries(input: {
  readonly document: CoachDocument;
  readonly transactions: readonly Transaction[];
  readonly today: string;
  readonly now: Date;
}): CoachEntry[] {
  const { document, transactions, today, now } = input;
  const { settings, mealWindows, verdicts } = document;
  const upcoming = document.entries.filter((entry) => new Date(entry.at) > now);
  // A test the student just asked for is delivered whatever the switches say.
  const planned = upcoming.filter((entry) => entry.isTest);
  if (!settings.enabled) return planned;
  const add = (entry: Omit<CoachEntry, 'at' | 'writtenBy'>, at: Date, writtenBy: CoachEntry['writtenBy'] = 'rules') => {
    if (at > now) planned.push({ ...entry, at: at.toISOString(), writtenBy });
  };
  /** AI may cancel a reminder or write its text; without an answer the fixed rules decide. */
  const decide = (id: string, rules: { title: string; body: string } | null) => {
    const verdict = verdicts[id];
    if (!verdict) return rules && { ...rules, writtenBy: 'rules' as const };
    if (!verdict.notify) return null;
    if (verdict.title && verdict.body) return { title: verdict.title, body: verdict.body, writtenBy: 'ai' as const };
    return { ...(rules ?? { title: 'Hôm nay có vẻ còn thiếu khoản chi', body: 'Mở CARENTA kiểm tra lại nhé.' }), writtenBy: 'rules' as const };
  };

  for (let offset = 0; offset < DAYS_AHEAD; offset += 1) {
    const date = addDays(today, offset);
    const expenses = expensesOn(transactions, date);
    if (settings.kinds.meal) {
      for (const window of missingMeals(expenses, mealWindows)) {
        const id = `meal-${window.meal}-${date}`;
        const label = MEAL_LABELS[window.meal].toLowerCase();
        const text = decide(id, { title: `Bạn chưa ghi ${label}`, body: `Đã qua giờ ${label} thường ngày. Nếu đã ăn, ghi lại cho khỏi quên nhé.` });
        if (text) add({ id, kind: 'meal', title: text.title, body: text.body, route: '/capture/manual' }, mealReminderAt(date, window), text.writtenBy);
      }
    }
    if (settings.kinds.day_review) {
      const id = `review-${date}`;
      const text = decide(id, reviewDay(transactions, date, mealWindows));
      if (text) add({ id, kind: 'day_review', title: text.title, body: text.body, route: '/capture/manual' }, momentAt(date, REVIEW_TIME), text.writtenBy);
    }
  }
  if (settings.kinds.digest) {
    for (const { period, end } of nextDigests(today)) {
      const id = digestId(period, end);
      const verdict = verdicts[id];
      const text = verdict?.title && verdict.body ? { title: verdict.title, body: verdict.body } : genericDigest(period);
      add({ id, kind: 'digest', ...text, route: '/reports' }, momentAt(end, DIGEST_TIME), verdict?.title ? 'ai' : 'rules');
    }
  }
  if (settings.kinds.app_usage) {
    planned.push(...upcoming.filter((entry) => entry.kind === 'app_usage' && !entry.isTest));
  }
  return planned;
}

/** Delivered reminders stay as history; everything still to come is replaced by the new plan. */
export function mergeEntries(current: readonly CoachEntry[], planned: readonly CoachEntry[], now: Date): CoachEntry[] {
  const delivered = current
    .filter((entry) => new Date(entry.at) <= now && !planned.some(({ id }) => id === entry.id))
    .sort((a, b) => a.at.localeCompare(b.at));
  return [
    ...delivered.filter(({ kind }) => kind === 'digest').slice(-HISTORY_DIGESTS),
    ...delivered.filter(({ kind }) => kind !== 'digest').slice(-HISTORY_ENTRIES),
    ...planned,
  ];
}
