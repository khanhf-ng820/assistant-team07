import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';
import { Alert, Text } from 'react-native';
import type { BudgetSummaryResponse, TransactionResponse } from '../src/api/contracts';
import { ApiError } from '../src/api/errors';
import { AuthProvider } from '../src/auth/AuthContext';
import { LedgerProvider, resolveCategoryId, useLedger } from '../src/context/LedgerContext';
import type { CarentaApiClient, CarentaRuntime } from '../src/runtime/carentaRuntime';
import TransactionsHistoryScreen from '../app/transactions';

const mockBack = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({
    push: jest.fn(),
    back: mockBack,
    replace: jest.fn(),
  }),
}));

describe('TransactionsHistoryScreen & deleteTransaction', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('filters transactions by search and category and deletes an entry after confirmation', async () => {
    jest.spyOn(Alert, 'alert').mockImplementation((_title, _msg, buttons) => {
      buttons?.find((b) => b.style === 'destructive')?.onPress?.();
    });

    await render(
      <LedgerProvider initialDate="2024-07-10">
        <TransactionsHistoryScreen />
      </LedgerProvider>
    );

    expect(screen.getByText('Lịch sử giao dịch')).toBeTruthy();
    expect(screen.getByText('Cơm trưa')).toBeTruthy();
    expect(screen.getByText('GrabBike')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('filter-category-transport'));
    expect(screen.queryByText('Cơm trưa')).toBeNull();
    expect(screen.getByText('GrabBike')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('filter-category-all'));
    await fireEvent.changeText(screen.getByTestId('transactions-search-input'), 'Áo thun');
    expect(screen.getByText('Áo thun')).toBeTruthy();
    expect(screen.queryByText('GrabBike')).toBeNull();

    await fireEvent.press(screen.getByTestId('history-delete-tx-2024-07-10-3'));
    expect(screen.queryByText('Áo thun')).toBeNull();
    expect(screen.getByTestId('transactions-empty-state')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('transactions-back-button'));
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it('calls API deleteTransaction when deleting a hydrated server transaction', async () => {
    jest.spyOn(Alert, 'alert').mockImplementation((_title, _msg, buttons) => {
      buttons?.find((b) => b.style === 'destructive')?.onPress?.();
    });

    const serverTx: TransactionResponse = {
      id: 'srv-del-1',
      amount: 55000,
      kind: 'expense',
      category: 'food',
      date: '2026-12-06',
      note: 'Bún bò Huế',
      idempotency_key: 'k-del-1',
      created_at: '2026-12-06T05:00:00Z',
    };
    const summary: BudgetSummaryResponse = {
      cash: 500000,
      total_income: 0,
      total_expense: 55000,
      unpaid_commitments: 0,
      savings_allocated: 0,
      savings_reserved: 0,
      protected: 0,
      safe_to_spend: 500000,
      funding_shortfall: 0,
      days_remaining: 25,
      daily_budget: 200000,
      spent_today: 55000,
      remaining_today: 145000,
      is_overspent_today: false,
      overspent_amount_today: 0,
      subsequent_daily_budget: 20000,
      is_period_exhausted: false,
      engine: 'deterministic_zero_llm_math',
    };

    const deleteTransactionMock = jest.fn(async () => undefined);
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
        data: { items: [serverTx], total: 1, total_income: 0, total_expense: 55000 },
        source: 'network' as const,
        stale: false,
      })),
      deleteTransaction: deleteTransactionMock,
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
          <TransactionsHistoryScreen />
        </LedgerProvider>
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Bún bò Huế')).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId('history-delete-srv-del-1'));
    await waitFor(() => {
      expect(deleteTransactionMock).toHaveBeenCalledWith('srv-del-1');
    });
    expect(screen.queryByText('Bún bò Huế')).toBeNull();
  });

  it('resolves Vietnamese server category names and resets dailyBudgetLimit for empty accounts', async () => {
    const serverTx: TransactionResponse = {
      id: 'srv-vn-1',
      amount: 40000,
      kind: 'expense',
      category: 'Ăn uống',
      date: '2026-12-06',
      note: 'Bánh mì',
      idempotency_key: 'k-vn-1',
      created_at: '2026-12-06T03:00:00Z',
    };
    const emptySummary: BudgetSummaryResponse = {
      cash: 0,
      total_income: 0,
      total_expense: 0,
      unpaid_commitments: 0,
      savings_allocated: 0,
      savings_reserved: 0,
      protected: 0,
      safe_to_spend: 0,
      funding_shortfall: 0,
      days_remaining: 25,
      daily_budget: 0,
      spent_today: 0,
      remaining_today: 0,
      is_overspent_today: false,
      overspent_amount_today: 0,
      subsequent_daily_budget: 0,
      is_period_exhausted: false,
      engine: 'deterministic_zero_llm_math',
    };

    const apiClient = {
      getBudgetSummary: jest.fn(async () => ({
        data: emptySummary,
        source: 'network' as const,
        stale: false,
      })),
      getActiveGoal: jest.fn(async () => {
        throw new Error('no goal');
      }),
      listTransactions: jest.fn(async () => ({
        data: { items: [serverTx], total: 1, total_income: 0, total_expense: 40000 },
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

    function Probe() {
      const { transactions, dailyBudgetLimit } = useLedger();
      return (
        <>
          <Text testID="probe-cat">{transactions[0]?.categoryId ?? 'none'}</Text>
          <Text testID="probe-limit">{String(dailyBudgetLimit)}</Text>
        </>
      );
    }

    await render(
      <AuthProvider runtime={runtime}>
        <LedgerProvider>
          <Probe />
        </LedgerProvider>
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('probe-cat')).toHaveTextContent('food');
      expect(screen.getByTestId('probe-limit')).toHaveTextContent('0');
    });
  });

  it('guards resolveCategoryId against Object.prototype keys, reconciles 404 delete & dailyBudget, and preserves concurrent saves during hydration', async () => {
    expect(resolveCategoryId('toString')).toBe('other');
    expect(resolveCategoryId('constructor')).toBe('other');

    let resolveHydrateList!: (value: {
      data: { items: TransactionResponse[]; total: number; total_income: number; total_expense: number };
      fromCache: false;
    }) => void;
    let listCallCount = 0;
    const listTransactions = jest.fn(async () => {
      listCallCount += 1;
      if (listCallCount === 1) {
        return new Promise<{
          data: { items: TransactionResponse[]; total: number; total_income: number; total_expense: number };
          fromCache: false;
        }>((resolve) => {
          resolveHydrateList = resolve;
        });
      }
      return {
        data: {
          items: [
            {
              id: 'tx-concurrent',
              amount: 45000,
              kind: 'expense' as const,
              category: 'food',
              date: '2026-12-06',
              note: 'Bún bò',
              idempotency_key: 'tx-concurrent-1',
              created_at: '2026-12-06T03:00:00Z',
            },
          ],
          total: 1,
          total_income: 0,
          total_expense: 45000,
        },
        fromCache: false as const,
      };
    });

    const getBudgetSummary = jest
      .fn()
      .mockResolvedValueOnce({
        data: {
          cash: 500000,
          total_income: 0,
          total_expense: 0,
          unpaid_commitments: 0,
          savings_allocated: 0,
          savings_reserved: 0,
          protected: 0,
          safe_to_spend: 500000,
          funding_shortfall: 0,
          days_remaining: 25,
          daily_budget: 20000,
          spent_today: 0,
          remaining_today: 20000,
          is_overspent_today: false,
          overspent_amount_today: 0,
          subsequent_daily_budget: 0,
          is_period_exhausted: false,
          engine: 'deterministic_zero_llm_math',
        } satisfies BudgetSummaryResponse,
        fromCache: false as const,
      })
      .mockResolvedValue({
        data: {
          cash: 500000,
          total_income: 0,
          total_expense: 0,
          unpaid_commitments: 0,
          savings_allocated: 0,
          savings_reserved: 0,
          protected: 0,
          safe_to_spend: 500000,
          funding_shortfall: 0,
          days_remaining: 25,
          daily_budget: 25000,
          spent_today: 0,
          remaining_today: 25000,
          is_overspent_today: false,
          overspent_amount_today: 0,
          subsequent_daily_budget: 0,
          is_period_exhausted: false,
          engine: 'deterministic_zero_llm_math',
        } satisfies BudgetSummaryResponse,
        fromCache: false as const,
      });

    const deleteTransactionApi = jest.fn(async () => {
      throw new ApiError({
        code: 'NOT_FOUND',
        message: 'Not found',
        status: 404,
        retryable: false,
      });
    });

    const apiClient = {
      getBudgetSummary,
      getActiveGoal: jest.fn(async () => {
        throw new Error('none');
      }),
      listTransactions,
      deleteTransaction: deleteTransactionApi,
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

    let ledgerRef!: ReturnType<typeof useLedger>;
    function Probe() {
      const ctx = useLedger();
      ledgerRef = ctx;
      return (
        <>
          <Text testID="race-count">{String(ctx.transactions.length)}</Text>
          <Text testID="race-limit">{String(ctx.dailyBudgetLimit)}</Text>
        </>
      );
    }

    await render(
      <AuthProvider runtime={runtime}>
        <LedgerProvider>
          <Probe />
        </LedgerProvider>
      </AuthProvider>
    );

    await waitFor(() => expect(listTransactions).toHaveBeenCalledTimes(1));

    // Confirm an expense BEFORE the first stale hydration snapshot returns
    await act(async () => {
      ledgerRef.addConfirmedExpense({
        id: 'tx-concurrent',
        amount: 45000,
        kind: 'expense',
        category: 'food',
        date: '2026-12-06',
        note: 'Bún bò',
        idempotency_key: 'tx-concurrent-1',
        created_at: '2026-12-06T03:00:00Z',
      });

      resolveHydrateList({
        data: { items: [], total: 0, total_income: 0, total_expense: 0 },
        fromCache: false,
      });
    });

    await waitFor(() => {
      expect(listTransactions).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('race-count')).toHaveTextContent('1');
    });

    // 404 on DELETE is treated as already absent and refreshes dailyBudgetLimit
    let delResult!: Awaited<ReturnType<typeof ledgerRef.deleteTransaction>>;
    await act(async () => {
      delResult = await ledgerRef.deleteTransaction('tx-concurrent');
    });
    expect(delResult).toEqual({ ok: true });
    await waitFor(() => {
      expect(screen.getByTestId('race-count')).toHaveTextContent('0');
      expect(screen.getByTestId('race-limit')).toHaveTextContent('25000');
    });
  });
});
