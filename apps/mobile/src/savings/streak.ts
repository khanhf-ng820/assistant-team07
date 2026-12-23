import type { SavingsMovementResponse } from '../api/contracts';
import { addDays } from './goal';

export interface Streak {
  readonly current: number;
  readonly best: number;
  /** Days on which money went into the jar. */
  readonly days: ReadonlySet<string>;
}

/**
 * Days in a row with a deposit, however small. A finished day without one ends the streak; today and
 * short days that still wait for the student's answer neither add to it nor end it.
 */
export function buildStreak(
  movements: readonly SavingsMovementResponse[], waitingDates: readonly string[], today: string
): Streak {
  const days = new Set(movements.filter(({ kind, date }) => kind === 'deposit' && date <= today).map(({ date }) => date));
  const waiting = new Set([...waitingDates, today].filter((date) => !days.has(date)));
  const first = [...days].reduce((earliest, date) => (date < earliest ? date : earliest), today);

  let current = 0;
  let best = 0;
  for (let date = first; date <= today; date = addDays(date, 1)) {
    if (days.has(date)) current += 1;
    else if (!waiting.has(date)) current = 0;
    best = Math.max(best, current);
  }
  return { current, best, days };
}
