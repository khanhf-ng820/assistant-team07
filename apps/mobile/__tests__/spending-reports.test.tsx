import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';
import { CategoryDonut } from '../src/components/reports/CategoryDonut';
import React from 'react';
import type { SpendingReportResponse } from '../src/api/contracts';
import { AuthProvider } from '../src/auth/AuthContext';
import ReportsScreen from '../app/reports';
import { LedgerProvider } from '../src/context/LedgerContext';
import { buildLocalSpendingReport } from '../src/reports/spendingReport';
import type { CarentaApiClient, CarentaRuntime } from '../src/runtime/carentaRuntime';
import { todayInVietnam } from '../src/savings/goal';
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
      {
        id: 'income', kind: 'income', amount: 500000, categoryId: 'other',
        note: 'Làm thêm', date: '2024-07-10', time: '11:00',
        createdAt: '2024-07-10T04:00:00.000Z',
      },
    ];

    const weekReport = buildLocalSpendingReport(txs, 'week', '2024-07-10');
    expect(weekReport.total_expense).toBe(200000);
    expect(weekReport.total_income).toBe(500000);
    expect(weekReport.bars[2].total_income).toBe(500000);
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

  it('draws one ring slice per category, sized by its share', async () => {
    await render(
      <CategoryDonut
        trackColor="#EEEEEE"
        slices={[{ key: 'food', value: 300, color: '#111111' }, { key: 'none', value: 0, color: '#222222' }, { key: 'bills', value: 100, color: '#333333' }]}
      >
        <Text>Tổng chi</Text>
      </CategoryDonut>
    );
    const slices = screen.getAllByTestId(/^donut-slice-/, { includeHiddenElements: true });
    expect(slices.map((slice) => slice.props.testID)).toEqual(['donut-slice-food', 'donut-slice-bills']);
    const [food, bills] = slices.map((slice) => slice.props);
    // Bills starts where food ends, three quarters of the way round.
    expect(food.strokeDashoffset).toBeCloseTo(0);
    expect(-bills.strokeDashoffset / food.strokeDasharray[1]).toBeCloseTo(0.75);
  });

  it('switches between Tuần / Tháng / Năm and renders charts, table, and AI card', async () => {
    const { getByTestId, getByText } = await render(
      <LedgerProvider>
        <ReportsScreen />
      </LedgerProvider>
    );

    expect(getByTestId('spending-bar-chart')).toBeTruthy();
    expect(getByTestId('report-date-range')).toBeTruthy();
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

  it('fetches Gemini AI coaching cards from API when configured and displays positive/warning cards', async () => {
    jest.useFakeTimers({
      doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    });
    jest.setSystemTime(new Date('2026-12-06T05:00:00Z'));
    try {
      const todayKey = todayInVietnam();
    const serverReport: SpendingReportResponse = {
      period: 'week',
      start_date: todayKey,
      end_date: todayKey,
      total_expense: 250000,
      total_income: 0,
      previous_total_expense: 200000,
      change_percent: 25,
      bars: [
        {
          label: 'CN',
          start_date: todayKey,
          end_date: todayKey,
          total_expense: 250000,
          total_income: 0,
        },
      ],
      categories: [
        { category: 'Ăn uống', amount: 180000, percentage: 72 },
        { category: 'Di chuyển', amount: 70000, percentage: 28 },
      ],
      coaching_nudges: [
        {
          id: 'gemini-card-1',
          title: 'Di chuyển được kiểm soát tốt',
          message: 'Chi phí Di chuyển tuần này chỉ ở mức 70.000 ₫.',
          advice: 'Tiếp tục duy trì đi xe buýt hoặc ghép chuyến để tiết kiệm.',
          severity: 'positive',
          badge_label: 'Tiếp tục phát huy',
          category: 'Di chuyển',
          suggested_daily_cut: 0,
        },
        {
          id: 'gemini-card-2',
          title: 'Ăn uống tăng cao',
          message: 'Ăn uống chiếm 72% tổng chi tuần này (180.000 ₫).',
          advice: 'Nấu ăn ở nhà 2 bữa/tuần để giảm 20.000 ₫/ngày.',
          severity: 'warning',
          badge_label: 'Cần điều chỉnh gấp',
          category: 'Ăn uống',
          suggested_daily_cut: 20000,
        },
      ],
      engine: 'gemini_report_coach',
    };

    const getSpendingReport = jest.fn(async () => ({
      data: serverReport,
      source: 'network' as const,
      stale: false,
    }));

    const apiClient = {
      getBudgetSummary: jest.fn(async () => ({
        data: {
          cash: 0,
          total_income: 0,
          total_expense: 250000,
          unpaid_commitments: 0,
          savings_allocated: 0,
          savings_reserved: 0,
          protected: 0,
          safe_to_spend: 0,
          funding_shortfall: 0,
          days_remaining: 20,
          daily_budget: 200000,
          spent_today: 0,
          remaining_today: 200000,
          is_overspent_today: false,
          overspent_amount_today: 0,
          subsequent_daily_budget: 0,
          is_period_exhausted: false,
          engine: 'deterministic_zero_llm_math',
        },
        source: 'network' as const,
        stale: false,
      })),
      getActiveGoal: jest.fn(async () => {
        throw new Error('none');
      }),
      listTransactions: jest.fn(async () => ({
        data: { items: [], total: 0, total_income: 0, total_expense: 0 },
        source: 'network' as const,
        stale: false,
      })),
      getSpendingReport,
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

    const { getByTestId, getByText } = await render(
      <AuthProvider runtime={runtime}>
        <LedgerProvider>
          <ReportsScreen />
        </LedgerProvider>
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('ai-coaching-source-badge')).toHaveTextContent('Gemini AI');
    });
    expect(getSpendingReport).toHaveBeenCalledWith(
      { period: 'week', today: todayKey },
      { allowOfflineFallback: false }
    );
    expect(getByText('Tiếp tục phát huy')).toBeTruthy();
    expect(getByText('Cần điều chỉnh gấp')).toBeTruthy();
    expect(getByText('Nấu ăn ở nhà 2 bữa/tuần để giảm 20.000 ₫/ngày.')).toBeTruthy();
    expect(getByTestId('report-total-expense')).toHaveTextContent('250.000 ₫');
    } finally {
      jest.useRealTimers();
    }
  });
});
