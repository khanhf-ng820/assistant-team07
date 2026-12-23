import { dateOfMonthDay, daysLeftInFinancialMonth, financialMonthOf } from '../src/budget/financialMonth';
import { derivePeriodSummary } from '../src/fixtures/initialLedger';
import {
  changeFixedItem, type FixedItemDraft, newFixedItem, paydayOf, replaceBills, SALARY_ID, unpaidBillsVnd, upcomingFixedVnd, withFixedItems,
} from '../src/planner/fixedItems';
import { occurrencesBetween } from '../src/planner/engine';
import { EMPTY_PLANNER_DATA } from '../src/planner/types';
import type { LocalLedgerSnapshot } from '../src/context/LedgerContext';
import type { Transaction } from '../src/types/transaction';

const rent: FixedItemDraft = { title: 'Tiền trọ', kind: 'expense', amountVnd: 1_500_000, monthDay: 5 };
const pay: FixedItemDraft = { title: 'Lương tháng', kind: 'income', amountVnd: 6_000_000, monthDay: 25 };

describe('financial month', () => {
  it('starts on payday and ends the day before the next one', () => {
    expect(financialMonthOf('2026-12-23', 1)).toEqual({ start: '2026-12-01', end: '2026-12-31' });
    expect(financialMonthOf('2026-12-24', 25)).toEqual({ start: '2026-11-25', end: '2026-12-24' });
    expect(financialMonthOf('2026-12-25', 25)).toEqual({ start: '2026-12-25', end: '2027-01-24' });
    expect(financialMonthOf('2026-12-25', 25, -1)).toEqual({ start: '2026-11-25', end: '2026-12-24' });
    expect(daysLeftInFinancialMonth('2026-12-24', 25)).toBe(1);
    expect(daysLeftInFinancialMonth('2026-12-25', 25)).toBe(31);
  });

  it('uses the last day of a month that has no such day', () => {
    expect(dateOfMonthDay(2027, 2, 31)).toBe('2027-02-28');
    expect(dateOfMonthDay(2028, 2, 30)).toBe('2028-02-29');
    expect(financialMonthOf('2027-02-27', 31)).toEqual({ start: '2027-01-31', end: '2027-02-27' });
    expect(financialMonthOf('2027-02-28', 31)).toEqual({ start: '2027-02-28', end: '2027-03-30' });
  });
});

describe('fixed items', () => {
  it('come once a month and are protected until their day is recorded', () => {
    const item = newFixedItem('f1', rent, '2026-12-01');
    expect(occurrencesBetween([item], '2026-12-01', '2027-02-28').map(({ date }) => date)).toEqual(['2026-12-05', '2027-01-05', '2027-02-05']);
    expect(unpaidBillsVnd([item], '2026-12-23')).toBe(1_500_000);
    const paid = { ...item, postedDates: ['2026-12-05'] };
    expect(unpaidBillsVnd([paid], '2026-12-23')).toBe(0);
    // Looking back at a day before it was paid, the money was still protected.
    expect(unpaidBillsVnd([paid], '2026-12-04')).toBe(1_500_000);
    expect(unpaidBillsVnd([paid], '2027-01-01')).toBe(1_500_000);
  });

  it('are never written daily by an app version that does not know monthly items', () => {
    const { monthDay: _unknown, ...asOldVersionReadsIt } = newFixedItem('f1', rent, '2026-12-01');
    expect(occurrencesBetween([asOldVersionReadsIt], '2026-12-01', '2026-12-31')).toEqual([]);
  });

  it('do not take a paid bill twice in a month when its day changes', () => {
    const paid = { ...newFixedItem('f1', rent, '2026-12-01'), postedDates: ['2026-12-05'] };
    const moved = changeFixedItem(paid, { ...rent, monthDay: 28 }, '2026-12-23', 1);
    expect(unpaidBillsVnd([moved], '2026-12-23')).toBe(0);
    expect(occurrencesBetween([moved], '2026-12-23', '2027-01-31').map(({ date }) => date)).toEqual(['2027-01-28']);
    const unpaid = changeFixedItem({ ...paid, postedDates: [] }, { ...rent, monthDay: 28 }, '2026-12-23', 1);
    expect(unpaidBillsVnd([unpaid], '2026-12-23')).toBe(1_500_000);
  });

  it('take the payday from the monthly pay', () => {
    expect(paydayOf([newFixedItem('f1', rent, '2026-12-01')])).toBe(1);
    expect(paydayOf([newFixedItem(SALARY_ID, pay, '2026-12-01')])).toBe(25);
  });

  it('turn the monthly costs of earlier versions into bills once, and keep a sum nobody can explain', () => {
    const commitments = [{ id: 'c1', title: 'Tiền trọ', amountVnd: 1_500_000, dueDay: 5 }];
    const ledger = { unpaidCommitments: 1_500_000, onboardingProfile: { commitments } } as unknown as LocalLedgerSnapshot;
    const moved = withFixedItems(EMPTY_PLANNER_DATA, ledger, '2026-12-23');
    expect(moved.hasFixedItems).toBe(true);
    expect(moved.plans).toEqual([expect.objectContaining({ id: 'c1', monthDay: 5, startDate: '2026-12-01' })]);
    expect(unpaidBillsVnd(moved.plans, '2026-12-23')).toBe(1_500_000);
    expect(withFixedItems({ ...moved, plans: [] }, ledger, '2026-12-23').plans).toEqual([]);
    expect(withFixedItems(EMPTY_PLANNER_DATA, { ...ledger, unpaidCommitments: 900_000 }, '2026-12-23')).toBe(EMPTY_PLANNER_DATA);
    expect(withFixedItems(EMPTY_PLANNER_DATA, null, '2026-12-23')).toBe(EMPTY_PLANNER_DATA);
  });

  it('keep what was paid when the setup is done again', () => {
    const salary = newFixedItem(SALARY_ID, { ...pay, monthDay: 1 }, '2026-12-01');
    const paid = { ...newFixedItem('f1', rent, '2026-12-01'), postedDates: ['2026-12-05'] };
    const next = replaceBills([salary, paid], [
      { id: 'f1', title: 'Tiền trọ', amountVnd: 1_600_000, dueDay: 5 }, { id: 'n1', title: 'Internet', amountVnd: 200_000, dueDay: 28 },
    ], '2026-12-23');
    expect(next[0]).toBe(salary);
    expect(unpaidBillsVnd(next, '2026-12-23')).toBe(200_000);
  });
});

describe('totals of a financial month', () => {
  const tx = (id: string, date: string, amount: number, extra: Partial<Transaction> = {}): Transaction => ({
    id, date, amount, note: id, categoryId: 'food', time: '12:00', createdAt: `${date}T05:00:00.000Z`, ...extra,
  });

  it('include pay and bills but never judge a day by them', () => {
    const plans = [newFixedItem('f2', { ...rent, title: 'Internet', amountVnd: 200_000, monthDay: 28 }, '2026-12-01')];
    const cycle = financialMonthOf('2026-12-23', 1);
    const summary = derivePeriodSummary(2026, 12, cycle, [
      tx('pay', '2026-12-01', 6_000_000, { kind: 'income', fixed: true }),
      tx('gift', '2026-12-10', 100_000, { kind: 'income' }),
      tx('rent', '2026-12-05', 1_500_000, { fixed: true }),
      tx('lunch', '2026-12-05', 40_000),
      tx('before', '2026-11-30', 999_000),
    ], () => 100_000, { spentVnd: upcomingFixedVnd(plans, cycle, 'expense'), incomeVnd: 0 });
    expect(summary).toMatchObject({
      totalSpent: 1_740_000, fixedSpent: 1_700_000, totalIncome: 6_100_000, fixedIncome: 6_000_000, daysEvaluated: 1, daysOverBudget: 0,
    });
  });
});
