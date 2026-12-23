import { addDays, parseLocalDate } from '../savings/goal';
import { formatIsoDate, parseIsoDate } from '../types/transaction';

/** The financial month: it starts on payday and ends the day before the next one. */
export interface FinancialMonth {
  readonly start: string;
  readonly end: string;
}

/** The date of a monthly item in one month; a month without that day uses its last day. */
export function dateOfMonthDay(year: number, month: number, monthDay: number): string {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return formatIsoDate(year, month, Math.min(monthDay, lastDay));
}

function paydayMonthsAfter(year: number, month: number, months: number, payday: number): string {
  const index = year * 12 + (month - 1) + months;
  return dateOfMonthDay(Math.floor(index / 12), (((index % 12) + 12) % 12) + 1, payday);
}

/** The cycle that contains `date`, or the one `shift` months before or after it. */
export function financialMonthOf(date: string, payday: number, shift = 0): FinancialMonth {
  const { year, month } = parseIsoDate(date);
  const hasStarted = dateOfMonthDay(year, month, payday) <= date;
  const first = (hasStarted ? 0 : -1) + shift;
  return {
    start: paydayMonthsAfter(year, month, first, payday),
    end: addDays(paydayMonthsAfter(year, month, first + 1, payday), -1),
  };
}

/** Days until the next payday, `date` included. */
export function daysLeftInFinancialMonth(date: string, payday: number): number {
  const today = parseLocalDate(date);
  const end = parseLocalDate(financialMonthOf(date, payday).end);
  if (today === null || end === null) throw new Error(`Invalid ISO date: ${date}`);
  return end - today + 1;
}
