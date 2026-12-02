import { fireEvent, render } from '@testing-library/react-native';
import React from 'react';
import ReportsScreen from '../app/reports';
import { LedgerProvider } from '../src/context/LedgerContext';
import { buildLocalSpendingReport } from '../src/reports/spendingReport';
import type { Transaction } from '../src/types/transaction';

const mockPush = jest.fn();
const mockBack = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({
    push: mockPush,
    back: mockBack,
    replace: jest.fn(),
  }),
}));

describe('Spending reports & AI coaching (#55)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('computes period totals, category percentages, and coaching spike nudges', () => {
    const txs: Transaction[] = [
      {
        id: 'p1',
        amount: 100000,
        categoryId: 'food',
        note: 'Cà phê tuần trước',
        date: '2024-07-03',
        time: '09:00',
        createdAt: '2024-07-03T02:00:00.000Z',
      },
      {
        id: 'c1',
        amount: 140000,
        categoryId: 'food',
        note: 'Cà phê tuần này',
        date: '2024-07-10',
        time: '09:30',
        createdAt: '2024-07-10T02:30:00.000Z',
      },
      {
        id: 'c2',
        amount: 60000,
        categoryId: 'transport',
        note: 'Xe buýt',
        date: '2024-07-11',
        time: '14:00',
        createdAt: '2024-07-11T07:00:00.000Z',
      },
    ];

    const weekReport = buildLocalSpendingReport(txs, 'week', '2024-07-10');
    expect(weekReport.total_expense).toBe(200000);
    expect(weekReport.bars).toHaveLength(7);
    expect(weekReport.categories[0]).toEqual({
      category: 'Ăn uống',
      amount: 140000,
      percentage: 70,
    });
    expect(weekReport.categories[1]).toEqual({
      category: 'Di chuyển',
      amount: 60000,
      percentage: 30,
    });
    expect(weekReport.coaching_nudges[0].severity).toBe('warning');
    expect(weekReport.coaching_nudges[0].message).toContain('40%');

    const emptyReport = buildLocalSpendingReport([], 'month', '2024-07-10');
    expect(emptyReport.total_expense).toBe(0);
    expect(emptyReport.change_percent).toBeNull();
    expect(emptyReport.coaching_nudges[0].id).toBe('empty-period');
  });

  it('switches between Tuần / Tháng / Năm and renders charts, table, and AI card', async () => {
    const { getByTestId, getByText } = await render(
      <LedgerProvider>
        <ReportsScreen />
      </LedgerProvider>
    );

    expect(getByTestId('spending-bar-chart')).toBeTruthy();
    expect(getByTestId('category-donut-chart')).toBeTruthy();
    expect(getByTestId('category-breakdown-table')).toBeTruthy();
    expect(getByTestId('ai-coaching-card')).toBeTruthy();

    await fireEvent.press(getByTestId('period-toggle-month'));
    expect(getByTestId('bar-col-T1')).toBeTruthy();

    await fireEvent.press(getByTestId('period-toggle-year'));
    expect(getByTestId('bar-col-Th7')).toBeTruthy();
    expect(getByText('Trợ lý AI tài chính')).toBeTruthy();

    await fireEvent.press(getByTestId('reports-back-button'));
    expect(mockBack).toHaveBeenCalledTimes(1);
  });
});
