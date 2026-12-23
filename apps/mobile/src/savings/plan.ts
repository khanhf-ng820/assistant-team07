import type { SavingsMovementResponse } from '../api/contracts';
import { addDays, parseLocalDate, recommendSavings, type GoalStatus } from './goal';

export interface SavingsPlan {
  readonly status: GoalStatus;
  readonly remainingVnd: number;
  readonly savingDays: number;
  /** What to put aside each day and each 30 days to be on time; null when there is no time left or nothing to save. */
  readonly dailyVnd: number | null;
  readonly monthlyVnd: number | null;
  readonly savedTodayVnd: number;
  readonly savedThisMonthVnd: number;
  /** What is still missing today, counted from the savings at the start of the day. */
  readonly missingTodayVnd: number;
  /** When the goal is reached at the pace of the last weeks; null while there is too little history. */
  readonly expectedDate: string | null;
}

/** What to put aside each day before and after savings change; null when nothing is needed or the goal is overdue. */
export function dailyNeedChange(input: {
  readonly targetVnd: number;
  readonly deadline: string;
  readonly today: string;
  readonly savedVnd: number;
  readonly nextSavedVnd: number;
}): { readonly beforeVnd: number | null; readonly afterVnd: number | null } {
  const { targetVnd, deadline, today } = input;
  const need = (savedVnd: number) => recommendSavings({ targetVnd, savedVnd, today, deadline }).dailyVnd;
  return { beforeVnd: need(input.savedVnd), afterVnd: need(input.nextSavedVnd) };
}

const PACE_DAYS = 30;
const MIN_PACE_DAYS = 7;
const MAX_FORECAST_DAYS = 3_650;

const net = (movements: readonly SavingsMovementResponse[]) =>
  movements.reduce((sum, { kind, amount }) => sum + (kind === 'deposit' ? amount : -amount), 0);

export function buildSavingsPlan(input: {
  readonly targetVnd: number;
  readonly savedVnd: number;
  readonly deadline: string;
  readonly today: string;
  readonly movements: readonly SavingsMovementResponse[];
  /** First day of the financial month. */
  readonly monthStart: string;
}): SavingsPlan {
  const { targetVnd, savedVnd, deadline, today, movements } = input;
  const now = recommendSavings({ targetVnd, savedVnd, today, deadline });
  const savedTodayVnd = Math.max(0, net(movements.filter(({ date }) => date === today)));
  // Saving today must not make today's own target shrink while the student is saving.
  const atDayStart = recommendSavings({ targetVnd, savedVnd: Math.max(0, savedVnd - savedTodayVnd), today, deadline });

  const recent = movements.filter(({ date }) => date > addDays(today, -PACE_DAYS) && date <= today);
  const first = recent.reduce((earliest, { date }) => (date < earliest ? date : earliest), today);
  const paceDays = (parseLocalDate(today) ?? 0) - (parseLocalDate(first) ?? 0) + 1;
  const pace = net(recent) / paceDays;
  const forecastDays = pace > 0 ? Math.ceil(now.remainingVnd / pace) : Infinity;

  // Once today's share is in, what is left is spread over the other days again.
  const isDone = savedTodayVnd > 0 && savedTodayVnd >= (atDayStart.dailyVnd ?? 0);
  const ahead = isDone ? now : atDayStart;
  return {
    status: now.status,
    remainingVnd: now.remainingVnd,
    savingDays: now.savingDays,
    dailyVnd: ahead.dailyVnd,
    monthlyVnd: ahead.thirtyDayVnd,
    savedTodayVnd,
    savedThisMonthVnd: Math.max(0, net(movements.filter(({ date }) => date >= input.monthStart && date <= today))),
    missingTodayVnd: now.status === 'completed' ? 0 : Math.max(0, (atDayStart.dailyVnd ?? 0) - savedTodayVnd),
    expectedDate:
      now.remainingVnd > 0 && paceDays >= MIN_PACE_DAYS && forecastDays <= MAX_FORECAST_DAYS ? addDays(today, forecastDays) : null,
  };
}
