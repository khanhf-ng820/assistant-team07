import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';
import { StyleSheet } from 'react-native';
import type { BudgetSummaryResponse, TransactionResponse } from '../src/api/contracts';
import { AuthProvider } from '../src/auth/AuthContext';
import { MonthCalendar } from '../src/components/calendar/MonthCalendar';
import { LedgerProvider } from '../src/context/LedgerContext';
import type { CarentaApiClient, CarentaRuntime } from '../src/runtime/carentaRuntime';
import { todayInVietnam } from '../src/savings/goal';
import { colors } from '../src/theme';
import { parseIsoDate } from '../src/types/transaction';

describe('MonthCalendar', () => {
  it('renders July 2024 header, weekdays, and preserves overspent dot color on selected day', async () => {
    await render(
      <LedgerProvider initialDate="2024-07-10">
        <MonthCalendar mode="compact" />
      </LedgerProvider>
    );

    expect(screen.getByText('Tháng 7 năm 2024')).toBeTruthy();
    for (const wd of ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']) {
      expect(screen.getByText(wd)).toBeTruthy();
    }

    // Selected overspent day (2024-07-10) must retain red overspent dot color
    const selectedOverspentDot = screen.getByTestId('status-dot-2024-07-10');
    expect(StyleSheet.flatten(selectedOverspentDot.props.style).backgroundColor).toBe(
      colors.danger
    );

    // Within-budget day (2024-07-01) must use green success dot color
    const normalDot = screen.getByTestId('status-dot-2024-07-01');
    expect(StyleSheet.flatten(normalDot.props.style).backgroundColor).toBe(
      colors.success
    );

    // Unevaluated day (2024-07-16) must not render a budget dot
    expect(screen.queryByTestId('status-dot-2024-07-16')).toBeNull();

    expect(screen.getByText('Bình thường')).toBeTruthy();
    expect(screen.getByText('Vượt ngân sách')).toBeTruthy();
  });

  it('renders per-day amounts in detailed mode', async () => {
    await render(
      <LedgerProvider initialDate="2024-07-10">
        <MonthCalendar mode="detailed" />
      </LedgerProvider>
    );

    expect(screen.getByText('Lịch chi tiêu tháng')).toBeTruthy();
    // Day 10 total in fixture is 290k
    expect(screen.getByText('−290k')).toBeTruthy();
    expect(screen.getByTestId('status-dot-2024-07-10')).toBeTruthy();
  });

  it('renders received money separately from expenses in detailed mode', async () => {
    await render(
      <LedgerProvider
        initialDate="2024-07-10"
        initialTransactions={[
          {
            id: 'income-1',
            kind: 'income',
            amount: 500_000,
            categoryId: 'other',
            note: 'Được tặng',
            date: '2024-07-10',
            time: '10:00',
            createdAt: '2024-07-10T03:00:00.000Z',
          },
          {
            id: 'expense-1',
            kind: 'expense',
            amount: 50_000,
            categoryId: 'food',
            note: 'Cơm trưa',
            date: '2024-07-10',
            time: '12:00',
            createdAt: '2024-07-10T05:00:00.000Z',
          },
        ]}
      >
        <MonthCalendar mode="detailed" />
      </LedgerProvider>
    );

    expect(screen.getByTestId('calendar-income-2024-07-10')).toHaveTextContent('+500k');
    expect(screen.getByText('−50k')).toBeVisible();
  });

  it('labels leading previous-month and trailing next-month cells with their true month', async () => {
    await render(
      <LedgerProvider initialDate="2024-07-10">
        <MonthCalendar mode="compact" />
      </LedgerProvider>
    );

    // Navigate to August 2024 (starts Thursday -> leading days 29, 30, 31 belong to July)
    await fireEvent.press(screen.getByTestId('next-month-button'));
    expect(screen.getByText('Tháng 8 năm 2024')).toBeTruthy();

    const leadingJulyCell = screen.getByTestId('calendar-cell-2024-07-29');
    expect(leadingJulyCell.props.accessibilityLabel).toContain('Ngày 29 tháng 7');

    const trailingSeptCell = screen.getByTestId('calendar-cell-2024-09-01');
    expect(trailingSeptCell.props.accessibilityLabel).toContain('Ngày 1 tháng 9');
  });

  it('navigates dynamically across months and recalculates grid geometry', async () => {
    await render(
      <LedgerProvider initialDate="2024-07-10">
        <MonthCalendar mode="compact" />
      </LedgerProvider>
    );

    expect(screen.getByText('Tháng 7 năm 2024')).toBeTruthy();

    const nextButton = screen.getByTestId('next-month-button');
    await fireEvent.press(nextButton);
    expect(screen.getByText('Tháng 8 năm 2024')).toBeTruthy();

    const prevButton = screen.getByTestId('prev-month-button');
    await fireEvent.press(prevButton);
    expect(screen.getByText('Tháng 7 năm 2024')).toBeTruthy();

    await fireEvent.press(prevButton);
    expect(screen.getByText('Tháng 6 năm 2024')).toBeTruthy();
  });

  it('navigates across year boundaries (December to January)', async () => {
    await render(
      <LedgerProvider initialDate="2024-07-10">
        <MonthCalendar mode="compact" />
      </LedgerProvider>
    );

    const nextButton = screen.getByTestId('next-month-button');
    for (let i = 0; i < 5; i++) {
      await fireEvent.press(nextButton);
    }
    expect(screen.getByText('Tháng 12 năm 2024')).toBeTruthy();

    await fireEvent.press(nextButton);
    expect(screen.getByText('Tháng 1 năm 2025')).toBeTruthy();

    const prevButton = screen.getByTestId('prev-month-button');
    await fireEvent.press(prevButton);
    expect(screen.getByText('Tháng 12 năm 2024')).toBeTruthy();
  });

  it('handles selecting a date cell and calling back button in detailed mode', async () => {
    const onBackPress = jest.fn();

    await render(
      <LedgerProvider initialDate="2024-07-10">
        <MonthCalendar mode="detailed" onBackPress={onBackPress} />
      </LedgerProvider>
    );

    const backButton = screen.getByTestId('calendar-back-button');
    await fireEvent.press(backButton);
    expect(onBackPress).toHaveBeenCalledTimes(1);

    const day10Cell = screen.getByTestId('calendar-cell-2024-07-10');
    await fireEvent.press(day10Cell);
  });

  it('defaults to todayInVietnam and lets user jump back via the Hôm nay button', async () => {
    const todayKey = todayInVietnam();
    const { year, month } = parseIsoDate(todayKey);

    await render(
      <LedgerProvider>
        <MonthCalendar mode="compact" />
      </LedgerProvider>
    );

    expect(screen.getByText(`Tháng ${month} năm ${year}`)).toBeTruthy();
    const todayCell = screen.getByTestId(`calendar-cell-${todayKey}`);
    expect(todayCell.props.accessibilityHint).toBe('Hôm nay');
    expect(screen.queryByTestId('today-month-button')).toBeNull();

    await fireEvent.press(screen.getByTestId('prev-month-button'));
    expect(screen.getByTestId('today-month-button')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('today-month-button'));
    expect(screen.getByText(`Tháng ${month} năm ${year}`)).toBeTruthy();
    expect(screen.getByTestId(`calendar-cell-${todayKey}`).props.accessibilityState.selected).toBe(
      true
    );
  });

  it('hydrates server transactions into the current month calendar when API is configured', async () => {
    const todayKey = todayInVietnam();
    const serverTx: TransactionResponse = {
      id: 'srv-tx-1',
      amount: 120000,
      kind: 'expense',
      category: 'food',
      date: todayKey,
      note: 'Phở bò',
      idempotency_key: 'k-srv-1',
      created_at: `${todayKey}T02:00:00Z`,
    };
    const summary: BudgetSummaryResponse = {
      cash: 880000,
      total_income: 0,
      total_expense: 120000,
      unpaid_commitments: 0,
      savings_allocated: 0,
      savings_reserved: 0,
      protected: 0,
      safe_to_spend: 880000,
      funding_shortfall: 0,
      days_remaining: 10,
      daily_budget: 200000,
      spent_today: 120000,
      remaining_today: 80000,
      is_overspent_today: false,
      overspent_amount_today: 0,
      subsequent_daily_budget: 88000,
      is_period_exhausted: false,
      engine: 'deterministic_zero_llm_math',
    };
    const apiClient = {
      getBudgetSummary: jest.fn(async () => ({
        data: summary,
        source: 'network' as const,
        stale: false,
      })),
      getActiveGoal: jest.fn(async () => {
        throw new Error('no goal');
      }),
      listTransactions: jest.fn(async () => ({
        data: { items: [serverTx], total: 1, total_income: 0, total_expense: 120000 },
        source: 'network' as const,
        stale: false,
      })),
    } as unknown as CarentaApiClient;

    const snapshot = {
      status: 'local_dev' as const,
      isApiConfigured: true,
      authMode: { kind: 'local_dev' as const },
      student: null,
      error: null,
      canRetryRestore: false,
      apiBaseUrl: 'http://localhost:8000',
    };
    const runtime: CarentaRuntime = {
      getSnapshot: () => snapshot,
      subscribe: () => () => {},
      restore: async () => {},
      signIn: async () => {},
      signOut: async () => {},
      apiClient,
    };

    await render(
      <AuthProvider runtime={runtime}>
        <LedgerProvider>
          <MonthCalendar mode="detailed" />
        </LedgerProvider>
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId(`status-dot-${todayKey}`)).toBeTruthy();
    });
    expect(screen.getByText('−120k')).toBeTruthy();
  });
});
