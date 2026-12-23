/** What a day may use: what is free this period, counting that day's spending back in, spread over the days left. */
export function computeDailyAllowance(input: {
  readonly cash: number;
  readonly protectedFunds: number;
  readonly spentToday: number;
  readonly daysRemaining: number;
}): number {
  const discretionary = input.cash - input.protectedFunds + input.spentToday;
  return Math.max(0, Math.floor(discretionary / input.daysRemaining));
}
