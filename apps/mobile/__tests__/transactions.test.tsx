import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import React from 'react';
import { Alert, Text } from 'react-native';
import type { BudgetSummaryResponse, TransactionResponse } from '../src/api/contracts';
import { ApiError } from '../src/api/errors';
import { AuthProvider } from '../src/auth/AuthContext';
import { LedgerProvider, resolveCategoryId, useLedger } from '../src/context/LedgerContext';
import {
  clearTxTimeOverridesForTest,
  flushTxTimeStoreForTest,
  loadTxTimeOverrides,
  setTxTimeOverride,
} from '../src/ledger/txTimeStore';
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

  it('resolves Vietnamese server category names for hydrated transactions and updates budget for empty accounts', async () => {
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
    const nonEmptySummary: BudgetSummaryResponse = {
      cash: 200000,
      total_income: 0,
      total_expense: 40000,
      unpaid_commitments: 0,
      savings_allocated: 0,
      savings_reserved: 0,
      protected: 0,
      safe_to_spend: 200000,
      funding_shortfall: 0,
      days_remaining: 25,
      daily_budget: 8000,
      spent_today: 40000,
      remaining_today: 0,
      is_overspent_today: false,
      overspent_amount_today: 0,
      subsequent_daily_budget: 8000,
      is_period_exhausted: false,
      engine: 'deterministic_zero_llm_math',
    };

    const apiClient = {
      getBudgetSummary: jest.fn(async () => ({
        data: nonEmptySummary,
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
      expect(screen.getByTestId('probe-limit')).toHaveTextContent('8000');
    });

    // Separate empty-account case: 0 transactions, no active goal, daily_budget=0 still hydrates limit=0
    const emptySummary: BudgetSummaryResponse = {
      ...nonEmptySummary,
      cash: 0,
      total_expense: 0,
      daily_budget: 0,
      spent_today: 0,
      subsequent_daily_budget: 0,
    };
    const emptyRuntime: CarentaRuntime = {
      ...runtime,
      apiClient: {
        getBudgetSummary: jest.fn(async () => ({
          data: emptySummary,
          fromCache: false as const,
        })),
        getActiveGoal: jest.fn(async () => {
          throw new Error('no goal');
        }),
        listTransactions: jest.fn(async () => ({
          data: { items: [], total: 0, total_income: 0, total_expense: 0 },
          fromCache: false as const,
        })),
      } as unknown as CarentaApiClient,
    };

    function EmptyProbe() {
      const { transactions, dailyBudgetLimit } = useLedger();
      return (
        <>
          <Text testID="empty-count">{String(transactions.length)}</Text>
          <Text testID="empty-limit">{String(dailyBudgetLimit)}</Text>
        </>
      );
    }

    await render(
      <AuthProvider runtime={emptyRuntime}>
        <LedgerProvider>
          <EmptyProbe />
        </LedgerProvider>
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('empty-count')).toHaveTextContent('0');
      expect(screen.getByTestId('empty-limit')).toHaveTextContent('0');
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
      })
      .mockResolvedValue({
        data: {
          cash: 545000,
          total_income: 0,
          total_expense: 0,
          unpaid_commitments: 0,
          savings_allocated: 0,
          savings_reserved: 0,
          protected: 0,
          safe_to_spend: 545000,
          funding_shortfall: 0,
          days_remaining: 25,
          daily_budget: 30000,
          spent_today: 0,
          remaining_today: 30000,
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
      expect(screen.getByTestId('race-limit')).toHaveTextContent('25000');
    });

    // 404 on DELETE is treated as already absent and refreshes dailyBudgetLimit
    let delResult!: Awaited<ReturnType<typeof ledgerRef.deleteTransaction>>;
    await act(async () => {
      delResult = await ledgerRef.deleteTransaction('tx-concurrent');
    });
    expect(delResult).toEqual({ ok: true });
    await waitFor(() => {
      expect(screen.getByTestId('race-count')).toHaveTextContent('0');
      expect(screen.getByTestId('race-limit')).toHaveTextContent('30000');
    });
  });

  it('retries hydration on revision mismatch, schedules a delayed retry after 3 concurrent mutations, and skips stale delete summary refresh', async () => {
    const summaryTemplate = (dailyBudget: number, cash = 500000): BudgetSummaryResponse => ({
      cash,
      total_income: 0,
      total_expense: 0,
      unpaid_commitments: 0,
      savings_allocated: 0,
      savings_reserved: 0,
      protected: 0,
      safe_to_spend: cash,
      funding_shortfall: 0,
      days_remaining: 20,
      daily_budget: dailyBudget,
      spent_today: 0,
      remaining_today: dailyBudget,
      is_overspent_today: false,
      overspent_amount_today: 0,
      subsequent_daily_budget: 0,
      is_period_exhausted: false,
      engine: 'deterministic_zero_llm_math',
    });

    let hydrateCalls = 0;
    const getBudgetSummary = jest.fn(
      async (): Promise<{
        data: BudgetSummaryResponse;
        fromCache: false;
        ledgerRevision?: number;
      }> => {
        hydrateCalls += 1;
        if (hydrateCalls === 1) {
          return { data: summaryTemplate(22000), fromCache: false as const, ledgerRevision: 1 };
        }
        if (hydrateCalls <= 4) {
          // Return mismatched/concurrent states for the first 3 immediate attempts or delayed retry
          return { data: summaryTemplate(24000), fromCache: false as const, ledgerRevision: 2 };
        }
        return { data: summaryTemplate(19000, 410000), fromCache: false as const, ledgerRevision: 2 };
      }
    );

    let listCalls = 0;
    const listTransactions = jest.fn(async (_q?: unknown, _o?: unknown) => {
      listCalls += 1;
      if (listCalls === 1) {
        // Attempt 1 mismatches summary revision (2 vs 1) -> must retry with allowOfflineFallback: false
        return {
          data: { items: [], total: 0, total_income: 0, total_expense: 0 },
          fromCache: false as const,
          ledgerRevision: 2,
        };
      }
      return {
        data: {
          items: [
            {
              id: 'tx-rev-2',
              amount: 25000,
              kind: 'expense' as const,
              category: 'food',
              date: '2026-12-06',
              note: 'Bánh mì',
              idempotency_key: 'tx-rev-2',
              created_at: '2026-12-06T02:00:00Z',
            },
          ],
          total: 1,
          total_income: 0,
          total_expense: 25000,
        },
        fromCache: false as const,
        ledgerRevision: 2,
      };
    });

    const apiClient = {
      getBudgetSummary,
      getActiveGoal: jest.fn(async () => {
        throw new Error('none');
      }),
      listTransactions,
      deleteTransaction: jest.fn(async () => undefined),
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
          <Text testID="sync-count">{String(ctx.transactions.length)}</Text>
          <Text testID="sync-limit">{String(ctx.dailyBudgetLimit)}</Text>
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
      expect(getBudgetSummary).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('sync-limit')).toHaveTextContent('24000');
    });
    // Attempt 2 after revision mismatch disables offline fallback
    expect((listTransactions.mock.calls[1] as unknown[])[1]).toEqual({
      allowOfflineFallback: false,
    });

    // Trigger post-delete summary refresh that collides with a later local mutation
    let resolveDeleteRefresh!: (val: {
      data: BudgetSummaryResponse;
      fromCache: false;
      ledgerRevision?: number;
    }) => void;
    getBudgetSummary.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveDeleteRefresh = resolve;
        })
    );

    let delPromise!: ReturnType<typeof ledgerRef.deleteTransaction>;
    await act(async () => {
      delPromise = ledgerRef.deleteTransaction('tx-rev-2');
      await Promise.resolve();
    });

    await waitFor(() => expect(resolveDeleteRefresh).toBeDefined());
    await act(async () => {
      ledgerRef.addTransaction({
        amount: 90000,
        categoryId: 'food',
        note: 'Sau delete',
        date: '2026-12-06',
        time: '12:00',
      });
      resolveDeleteRefresh({
        data: summaryTemplate(11111, 111111),
        fromCache: false as const,
        ledgerRevision: 3,
      });
      await delPromise;
    });

    // Stale delete refresh MUST NOT overwrite dailyBudgetLimit (still 24000, not 11111)
    expect(screen.getByTestId('sync-limit')).toHaveTextContent('24000');
  });

  it('schedules a 250ms retry when 3 immediate hydration attempts are interrupted by local mutations', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick'] });
    try {
      let resolveSummary!: (val: {
        data: BudgetSummaryResponse;
        fromCache: false;
        ledgerRevision: number;
      }) => void;
      const getBudgetSummary = jest.fn(
        () =>
          new Promise<{
            data: BudgetSummaryResponse;
            fromCache: false;
            ledgerRevision: number;
          }>((resolve) => {
            resolveSummary = resolve;
          })
      );
      const listTransactions = jest.fn(async () => ({
        data: { items: [], total: 0, total_income: 0, total_expense: 0 },
        fromCache: false as const,
        ledgerRevision: 1,
      }));
      const apiClient = {
        getBudgetSummary,
        getActiveGoal: jest.fn(async () => {
          throw new Error('none');
        }),
        listTransactions,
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
        return <Text testID="delayed-limit">{String(ctx.dailyBudgetLimit)}</Text>;
      }

      const summaryPayload = (dailyBudget: number): BudgetSummaryResponse => ({
        cash: 300000,
        total_income: 0,
        total_expense: 0,
        unpaid_commitments: 0,
        savings_allocated: 0,
        savings_reserved: 0,
        protected: 0,
        safe_to_spend: 300000,
        funding_shortfall: 0,
        days_remaining: 10,
        daily_budget: dailyBudget,
        spent_today: 0,
        remaining_today: dailyBudget,
        is_overspent_today: false,
        overspent_amount_today: 0,
        subsequent_daily_budget: 0,
        is_period_exhausted: false,
        engine: 'deterministic_zero_llm_math',
      });

      await render(
        <AuthProvider runtime={runtime}>
          <LedgerProvider>
            <Probe />
          </LedgerProvider>
        </AuthProvider>
      );

      await act(async () => {
        jest.advanceTimersByTime(0);
        await Promise.resolve();
      });

      // Interrupt all 3 immediate attempts via local mutations
      for (let i = 0; i < 3; i += 1) {
        await act(async () => {
          await Promise.resolve();
        });
        await act(async () => {
          ledgerRef.addTransaction({
            amount: 1000 * (i + 1),
            categoryId: 'food',
            note: `Local ${i}`,
            date: '2026-12-06',
            time: '09:00',
          });
          resolveSummary({
            data: summaryPayload(15000),
            fromCache: false as const,
            ledgerRevision: 1,
          });
          await Promise.resolve();
        });
      }

      expect(getBudgetSummary).toHaveBeenCalledTimes(3);

      // Advancing 250ms triggers the scheduled hydration retry once mutations settle
      await act(async () => {
        jest.advanceTimersByTime(250);
        await Promise.resolve();
      });
      expect(getBudgetSummary).toHaveBeenCalledTimes(4);

      await act(async () => {
        resolveSummary({
          data: summaryPayload(33000),
          fromCache: false as const,
          ledgerRevision: 1,
        });
        await Promise.resolve();
      });
      expect(screen.getByTestId('delayed-limit')).toHaveTextContent('33000');
    } finally {
      jest.useRealTimers();
    }
  });

  it('retries hydration when listTransactions fails once while summary.total_expense > 0', async () => {
    const summaryData: BudgetSummaryResponse = {
      cash: 455000,
      total_income: 500000,
      total_expense: 45000,
      unpaid_commitments: 0,
      savings_allocated: 0,
      savings_reserved: 0,
      protected: 0,
      safe_to_spend: 455000,
      funding_shortfall: 0,
      days_remaining: 10,
      daily_budget: 45500,
      spent_today: 45000,
      remaining_today: 500,
      is_overspent_today: false,
      overspent_amount_today: 0,
      subsequent_daily_budget: 0,
      is_period_exhausted: false,
      engine: 'deterministic_zero_llm_math',
    };

    const getBudgetSummary = jest.fn(async () => ({
      data: summaryData,
      fromCache: false as const,
      ledgerRevision: 1,
    }));
    const listTransactions = jest
      .fn()
      .mockRejectedValueOnce(new Error('transient list timeout'))
      .mockResolvedValueOnce({
        data: {
          items: [
            {
              id: 'tx-recovered',
              amount: 45000,
              kind: 'expense' as const,
              category: 'food',
              date: '2026-12-06',
              note: 'Phở bò',
              idempotency_key: 'tx-recovered-1',
              created_at: '2026-12-06T03:00:00Z',
            },
          ],
          total: 1,
          total_income: 0,
          total_expense: 45000,
        },
        fromCache: false as const,
        ledgerRevision: 1,
      });

    const apiClient = {
      getBudgetSummary,
      getActiveGoal: jest.fn(async () => {
        throw new Error('none');
      }),
      listTransactions,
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
      const { transactions, availableBalance } = useLedger();
      return (
        <>
          <Text testID="retry-tx-count">{String(transactions.length)}</Text>
          <Text testID="retry-balance">{String(availableBalance)}</Text>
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
      expect(listTransactions).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('retry-tx-count')).toHaveTextContent('1');
      expect(screen.getByTestId('retry-balance')).toHaveTextContent('455000');
    });
  });

  it('keeps income transactions in history, persists explicit time overrides, checks goal revision, retries retryable summary errors, and deduplicates delayed habit confirms across delete', async () => {
    jest.spyOn(Alert, 'alert').mockImplementation((_title, _msg, buttons) => {
      buttons?.find((b) => b.style === 'destructive')?.onPress?.();
    });
    clearTxTimeOverridesForTest();

    const incomeTx: TransactionResponse = {
      id: 'tx-inc-1',
      amount: 300000,
      kind: 'income',
      category: 'other',
      date: '2026-12-06',
      note: 'Học bổng tuần',
      idempotency_key: 'inc-1',
      created_at: '2026-12-06T03:00:00Z',
    };
    const expenseTx: TransactionResponse = {
      id: 'tx-exp-1',
      amount: 50000,
      kind: 'expense',
      category: 'food',
      date: '2026-12-06',
      note: 'Ăn trưa',
      idempotency_key: 'exp-1',
      created_at: '2026-12-06T05:00:00Z',
    };
    const habitTx: TransactionResponse = {
      id: 'tx-habit-1',
      amount: 25000,
      kind: 'expense',
      category: 'food',
      date: '2026-12-06',
      note: 'Cà phê thói quen',
      idempotency_key: 'habit-1',
      created_at: '2026-12-06T02:00:00Z',
    };

    const summaryBase: BudgetSummaryResponse = {
      cash: 550000,
      total_income: 300000,
      total_expense: 50000,
      unpaid_commitments: 0,
      savings_allocated: 0,
      savings_reserved: 0,
      protected: 0,
      safe_to_spend: 550000,
      funding_shortfall: 0,
      days_remaining: 20,
      daily_budget: 27500,
      spent_today: 50000,
      remaining_today: 0,
      is_overspent_today: false,
      overspent_amount_today: 0,
      subsequent_daily_budget: 27500,
      is_period_exhausted: false,
      engine: 'deterministic_zero_llm_math',
    };

    let deletedExp = false;
    let summaryCall = 0;
    const getBudgetSummary = jest.fn(async () => {
      summaryCall += 1;
      if (summaryCall === 1) {
        // Attempt 0: matches list rev 1, but goal returns rev 2 -> mismatch
        return { data: summaryBase, fromCache: false as const, ledgerRevision: 1 };
      }
      if (summaryCall === 2) {
        // Attempt 1: retryable 503 failure -> schedules 250ms retry
        throw new ApiError({
          code: 'SERVER_ERROR',
          status: 503,
          retryable: true,
          message: 'Temporary unavailable',
        });
      }
      if (deletedExp) {
        return {
          data: { ...summaryBase, cash: 575000, total_expense: 25000 },
          fromCache: false as const,
          ledgerRevision: 3,
        };
      }
      return { data: summaryBase, fromCache: false as const, ledgerRevision: 2 };
    });

    const getActiveGoal = jest.fn(async () => ({
      data: {
        id: 'goal-1',
        title: 'Tai nghe',
        target_amount: 2000000,
        deadline: '2026-12-30',
        allocated_amount: summaryCall >= 2 ? 100000 : 0,
        remaining_target: 1900000,
        saving_days: 20,
        suggested_daily_saving: 95000,
        status: 'on_track' as const,
        is_completed: false,
        created_at: '2026-12-01T00:00:00Z',
      },
      fromCache: false as const,
      ledgerRevision: summaryCall === 1 ? 2 : deletedExp ? 3 : 2,
    }));

    const listTransactions = jest.fn(async () => {
      if (deletedExp) {
        return {
          data: {
            items: [incomeTx, habitTx],
            total: 2,
            total_income: 300000,
            total_expense: 25000,
          },
          fromCache: false as const,
          ledgerRevision: 3,
        };
      }
      return {
        data: {
          items: [incomeTx, expenseTx],
          total: 2,
          total_income: 300000,
          total_expense: 50000,
        },
        fromCache: false as const,
        ledgerRevision: summaryCall === 1 ? 1 : 2,
      };
    });

    const deleteTransactionMock = jest.fn(async () => {
      deletedExp = true;
    });

    const apiClient = {
      getBudgetSummary,
      getActiveGoal,
      listTransactions,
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

    let ledgerRef!: ReturnType<typeof useLedger>;
    function Probe() {
      const ctx = useLedger();
      ledgerRef = ctx;
      const expItem = ctx.historyTransactions.find((t) => t.id === 'tx-exp-1');
      return (
        <>
          <Text testID="inc-goal-saved">{String(ctx.onboardingProfile?.goal.initialSavedVnd ?? -1)}</Text>
          <Text testID="inc-exp-count">{String(ctx.transactions.length)}</Text>
          <Text testID="inc-hist-count">{String(ctx.historyTransactions.length)}</Text>
          <Text testID="inc-balance">{String(ctx.availableBalance)}</Text>
          <Text testID="inc-exp-time">{expItem?.time ?? 'none'}</Text>
        </>
      );
    }

    const rendered = await render(
      <AuthProvider runtime={runtime}>
        <LedgerProvider>
          <Probe />
          <TransactionsHistoryScreen />
        </LedgerProvider>
      </AuthProvider>
    );

    // Recovers from goal revision mismatch + retryable 503 via 250ms retry
    await waitFor(() => {
      expect(screen.getByTestId('inc-goal-saved')).toHaveTextContent('100000');
      expect(screen.getByTestId('inc-exp-count')).toHaveTextContent('1');
      expect(screen.getByTestId('inc-hist-count')).toHaveTextContent('2');
      expect(screen.getByTestId('history-income-badge-tx-inc-1')).toBeTruthy();
      expect(screen.getByText('+300.000 ₫')).toBeTruthy();
    });

    // Save explicit time override for tx-exp-1, flush to SecureStore, clear memory cache, and confirm remount restores it from storage
    const storageMap = new Map<string, string>();
    const getSpy = jest
      .spyOn(SecureStore, 'getItemAsync')
      .mockImplementation(async (key: string) => storageMap.get(key) ?? null);
    const setSpy = jest
      .spyOn(SecureStore, 'setItemAsync')
      .mockImplementation(async (key: string, value: string) => {
        storageMap.set(key, value);
      });

    await act(async () => {
      ledgerRef.addConfirmedExpense(expenseTx, { time: '08:15' });
      await flushTxTimeStoreForTest();
    });
    expect(screen.getByTestId('inc-exp-time')).toHaveTextContent('08:15');
    expect(storageMap.size).toBe(1);

    await rendered.unmount();
    clearTxTimeOverridesForTest();
    await render(
      <AuthProvider runtime={runtime}>
        <LedgerProvider>
          <Probe />
          <TransactionsHistoryScreen />
        </LedgerProvider>
      </AuthProvider>
    );
    await waitFor(() => {
      expect(screen.getByTestId('inc-exp-time')).toHaveTextContent('08:15');
    });
    getSpy.mockRestore();
    setSpy.mockRestore();

    // Delete tx-exp-1: server refresh includes tx-habit-1 and cash=575000.
    // Subsequent delayed addConfirmedExpense(habitTx) deduplicates and keeps balance 575000.
    await fireEvent.press(screen.getByTestId('history-delete-tx-exp-1'));
    await waitFor(() => {
      expect(screen.getByTestId('inc-balance')).toHaveTextContent('575000');
      expect(screen.getByTestId('inc-exp-count')).toHaveTextContent('1');
    });
    await act(async () => {
      ledgerRef.addConfirmedExpense(habitTx);
    });
    expect(screen.getByTestId('inc-balance')).toHaveTextContent('575000');
    expect(screen.getByTestId('inc-exp-count')).toHaveTextContent('1');
  });

  it('preserves stored time overrides across transient SecureStore read failures', async () => {
    clearTxTimeOverridesForTest();
    const backing = new Map<string, string>([
      ['carenta.ledger.txTimeOverrides.v1', JSON.stringify({ 'tx-old': '07:10' })],
    ]);
    let failRead = true;
    const getSpy = jest.spyOn(SecureStore, 'getItemAsync').mockImplementation(async (key: string) => {
      if (failRead) {
        throw new Error('keychain locked');
      }
      return backing.get(key) ?? null;
    });
    const setSpy = jest
      .spyOn(SecureStore, 'setItemAsync')
      .mockImplementation(async (key: string, value: string) => {
        backing.set(key, value);
      });

    try {
      await loadTxTimeOverrides();
      setTxTimeOverride('tx-new', '09:45');
      await flushTxTimeStoreForTest();
      // While read fails, SecureStore MUST NOT be overwritten with partial map
      expect(setSpy).not.toHaveBeenCalled();

      // Once SecureStore recovers, loadTxTimeOverrides() alone flushes pending tx-new merged with tx-old
      failRead = false;
      const flushedOnLoad = await loadTxTimeOverrides();
      expect(flushedOnLoad).toEqual({
        'tx-old': '07:10',
        'tx-new': '09:45',
      });
      expect(setSpy).toHaveBeenCalledTimes(1);

      clearTxTimeOverridesForTest();
      const restored = await loadTxTimeOverrides();
      expect(restored).toEqual({
        'tx-old': '07:10',
        'tx-new': '09:45',
      });
    } finally {
      getSpy.mockRestore();
      setSpy.mockRestore();
      clearTxTimeOverridesForTest();
    }
  });

  it('retries failed listTransactions even when summary totals are zero, retries absent-goal revision mismatches, and prevents delete refresh from overwriting newer hydration or double-subtracting delayed habits', async () => {
    const staleTx: TransactionResponse = {
      id: 'tx-deleted-other-device',
      amount: 30000,
      kind: 'expense',
      category: 'food',
      date: '2026-12-06',
      note: 'Đã xóa nơi khác',
      idempotency_key: 'stale-other',
      created_at: '2026-12-06T02:00:00Z',
    };
    const zeroSummary: BudgetSummaryResponse = {
      cash: 0,
      total_income: 0,
      total_expense: 0,
      unpaid_commitments: 0,
      savings_allocated: 0,
      savings_reserved: 0,
      protected: 0,
      safe_to_spend: 0,
      funding_shortfall: 0,
      days_remaining: 20,
      daily_budget: 0,
      spent_today: 0,
      remaining_today: 0,
      is_overspent_today: false,
      overspent_amount_today: 0,
      subsequent_daily_budget: 0,
      is_period_exhausted: false,
      engine: 'deterministic_zero_llm_math',
    };

    let listAttempt = 0;
    const listTransactionsZero = jest.fn(async () => {
      listAttempt += 1;
      if (listAttempt === 1) {
        throw new Error('temporary list outage');
      }
      return {
        data: { items: [], total: 0, total_income: 0, total_expense: 0 },
        fromCache: false as const,
        ledgerRevision: 3,
      };
    });
    // Goal returns matching 404 revision (3) so retry is driven strictly by listTransactionsZero failing on zero totals
    const getActiveGoalMatching404 = jest.fn(async () => {
      throw new ApiError({
        code: 'NOT_FOUND',
        message: 'No active goal found',
        status: 404,
        ledgerRevision: 3,
        retryable: false,
      });
    });

    const zeroSnapshot = {
      status: 'local_dev' as const,
      isApiConfigured: true,
      authMode: { kind: 'local_dev' as const },
      student: null,
      error: null,
      canRetryRestore: false,
      apiBaseUrl: 'http://localhost:8000',
    };
    const zeroRuntime: CarentaRuntime = {
      getSnapshot: () => zeroSnapshot,
      subscribe: () => () => {},
      restore: async () => {},
      signIn: async () => {},
      signOut: async () => {},
      apiClient: {
        getBudgetSummary: jest.fn(async () => ({
          data: zeroSummary,
          fromCache: false as const,
          ledgerRevision: 3,
        })),
        getActiveGoal: getActiveGoalMatching404,
        listTransactions: listTransactionsZero,
      } as unknown as CarentaApiClient,
    };

    const zeroRender = await render(
      <AuthProvider runtime={zeroRuntime}>
        <LedgerProvider
          initialTransactions={[
            {
              id: staleTx.id,
              amount: staleTx.amount,
              kind: 'expense',
              categoryId: 'food',
              date: staleTx.date,
              note: staleTx.note ?? '',
              time: '09:00',
              createdAt: staleTx.created_at,
            },
          ]}
        >
          <TransactionsHistoryScreen />
        </LedgerProvider>
      </AuthProvider>
    );

    await waitFor(() => {
      expect(listTransactionsZero).toHaveBeenCalledTimes(2);
      expect(screen.queryByText('Đã xóa nơi khác')).toBeNull();
    });
    await zeroRender.unmount();

    // Separate case: successful listTransactions at rev 3, while absent-goal 404 returns stale rev 2 -> must still retry
    let goalMismatchAttempt = 0;
    const listTransactionsHealthy = jest.fn(async () => ({
      data: { items: [], total: 0, total_income: 0, total_expense: 0 },
      fromCache: false as const,
      ledgerRevision: 3,
    }));
    const getActiveGoalMismatched404 = jest.fn(async () => {
      goalMismatchAttempt += 1;
      if (goalMismatchAttempt === 1) {
        throw new ApiError({
          code: 'NOT_FOUND',
          message: 'No active goal found',
          status: 404,
          ledgerRevision: 2,
          retryable: false,
        });
      }
      return {
        data: {
          id: 'goal-sync',
          title: 'Laptop',
          target_amount: 10000000,
          deadline: '2026-12-30',
          allocated_amount: 50000,
          remaining_target: 9950000,
          saving_days: 20,
          suggested_daily_saving: 497500,
          status: 'on_track' as const,
          is_completed: false,
          created_at: '2026-12-01T00:00:00Z',
        },
        fromCache: false as const,
        ledgerRevision: 3,
      };
    });
    const goalMismatchSnapshot = { ...zeroSnapshot };
    const goalMismatchRuntime: CarentaRuntime = {
      getSnapshot: () => goalMismatchSnapshot,
      subscribe: () => () => {},
      restore: async () => {},
      signIn: async () => {},
      signOut: async () => {},
      apiClient: {
        getBudgetSummary: jest.fn(async () => ({
          data: zeroSummary,
          fromCache: false as const,
          ledgerRevision: 3,
        })),
        getActiveGoal: getActiveGoalMismatched404,
        listTransactions: listTransactionsHealthy,
      } as unknown as CarentaApiClient,
    };
    function GoalSyncProbe() {
      const { onboardingProfile } = useLedger();
      return <Text testID="goal-sync-title">{onboardingProfile?.goal.title ?? 'none'}</Text>;
    }
    const goalMismatchRender = await render(
      <AuthProvider runtime={goalMismatchRuntime}>
        <LedgerProvider>
          <GoalSyncProbe />
        </LedgerProvider>
      </AuthProvider>
    );
    await waitFor(() => {
      expect(getActiveGoalMismatched404).toHaveBeenCalledTimes(2);
      expect(listTransactionsHealthy).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('goal-sync-title')).toHaveTextContent('Laptop');
    });
    await goalMismatchRender.unmount();

    // Verify failed post-delete listTransactions does not rebase cash before delayed habit confirmation,
    // and bounded retry later applies coherent cash + history without double-subtracting
    const expRow: TransactionResponse = {
      id: 'tx-del-target',
      amount: 50000,
      kind: 'expense',
      category: 'food',
      date: '2026-12-06',
      note: 'Bún cá',
      idempotency_key: 'del-target-1',
      created_at: '2026-12-06T03:00:00Z',
    };
    const delayedHabit: TransactionResponse = {
      id: 'tx-habit-delayed',
      amount: 25000,
      kind: 'expense',
      category: 'food',
      date: '2026-12-06',
      note: 'Trà đá thói quen',
      idempotency_key: 'habit-delayed-1',
      created_at: '2026-12-06T04:00:00Z',
    };

    let deletedTarget = false;
    let postDeleteListCalls = 0;
    const summaryForHabit = (cash: number, totalExpense: number): BudgetSummaryResponse => ({
      ...zeroSummary,
      cash,
      safe_to_spend: cash,
      total_expense: totalExpense,
      daily_budget: 25000,
      remaining_today: 25000,
    });

    const getBudgetSummaryHabit = jest.fn(async () => {
      if (!deletedTarget) {
        return { data: summaryForHabit(550000, 50000), fromCache: false as const, ledgerRevision: 1 };
      }
      return { data: summaryForHabit(575000, 25000), fromCache: false as const, ledgerRevision: 2 };
    });
    const listTransactionsHabit = jest.fn(async () => {
      if (!deletedTarget) {
        return {
          data: { items: [expRow], total: 1, total_income: 0, total_expense: 50000 },
          fromCache: false as const,
          ledgerRevision: 1,
        };
      }
      postDeleteListCalls += 1;
      if (postDeleteListCalls === 1) {
        throw new Error('post-delete list timeout');
      }
      return {
        data: { items: [delayedHabit], total: 1, total_income: 0, total_expense: 25000 },
        fromCache: false as const,
        ledgerRevision: 2,
      };
    });

    let ledgerRef2!: ReturnType<typeof useLedger>;
    function HabitProbe() {
      const ctx = useLedger();
      ledgerRef2 = ctx;
      return (
        <>
          <Text testID="habit-balance">{String(ctx.availableBalance)}</Text>
          <Text testID="habit-count">{String(ctx.transactions.length)}</Text>
        </>
      );
    }

    const habitSnapshot = {
      status: 'local_dev' as const,
      isApiConfigured: true,
      authMode: { kind: 'local_dev' as const },
      student: null,
      error: null,
      canRetryRestore: false,
      apiBaseUrl: 'http://localhost:8000',
    };
    const habitRuntime: CarentaRuntime = {
      getSnapshot: () => habitSnapshot,
      subscribe: () => () => {},
      restore: async () => {},
      signIn: async () => {},
      signOut: async () => {},
      apiClient: {
        getBudgetSummary: getBudgetSummaryHabit,
        getActiveGoal: jest.fn(async () => {
          throw new Error('none');
        }),
        listTransactions: listTransactionsHabit,
        deleteTransaction: jest.fn(async () => {
          deletedTarget = true;
        }),
      } as unknown as CarentaApiClient,
    };

    const habitRender = await render(
      <AuthProvider runtime={habitRuntime}>
        <LedgerProvider>
          <HabitProbe />
        </LedgerProvider>
      </AuthProvider>
    );

    await waitFor(() => expect(screen.getByTestId('habit-balance')).toHaveTextContent('550000'));

    await act(async () => {
      await ledgerRef2.deleteTransaction('tx-del-target');
    });
    // Failed post-delete list MUST preserve locally adjusted cash (600000) rather than rebasing to 575000
    expect(screen.getByTestId('habit-balance')).toHaveTextContent('600000');
    expect(screen.getByTestId('habit-count')).toHaveTextContent('0');

    // Bounded retry fetches coherent list + cash together (including delayedHabit)
    await waitFor(() => {
      expect(listTransactionsHabit).toHaveBeenCalledTimes(3);
      expect(screen.getByTestId('habit-balance')).toHaveTextContent('575000');
      expect(screen.getByTestId('habit-count')).toHaveTextContent('1');
    });

    // Delayed HabitPrompt callback deduplicates and does NOT double-subtract 25000
    await act(async () => {
      ledgerRef2.addConfirmedExpense(delayedHabit);
    });
    expect(screen.getByTestId('habit-balance')).toHaveTextContent('575000');
    expect(screen.getByTestId('habit-count')).toHaveTextContent('1');
    await habitRender.unmount();
  });

  it('drops a delayed post-delete refresh that returns an older revision than published hydration', async () => {
    const revSummary = (cash: number, dailyBudget: number): BudgetSummaryResponse => ({
      cash,
      total_income: 0,
      total_expense: 0,
      unpaid_commitments: 0,
      savings_allocated: 0,
      savings_reserved: 0,
      protected: 0,
      safe_to_spend: cash,
      funding_shortfall: 0,
      days_remaining: 20,
      daily_budget: dailyBudget,
      spent_today: 0,
      remaining_today: dailyBudget,
      is_overspent_today: false,
      overspent_amount_today: 0,
      subsequent_daily_budget: 0,
      is_period_exhausted: false,
      engine: 'deterministic_zero_llm_math',
    });

    const olderItem: TransactionResponse = {
      id: 'tx-stale-item',
      amount: 10000,
      kind: 'expense',
      category: 'food',
      date: '2026-12-06',
      note: 'Cũ',
      idempotency_key: 'old-rev',
      created_at: '2026-12-06T02:00:00Z',
    };
    const newerItem: TransactionResponse = {
      id: 'tx-newer-hydrated',
      amount: 20000,
      kind: 'expense',
      category: 'food',
      date: '2026-12-06',
      note: 'Mới hơn từ hydration',
      idempotency_key: 'new-rev',
      created_at: '2026-12-06T03:00:00Z',
    };

    let stage: 'hydrate' | 'stale_delete' = 'hydrate';
    const revSnapshot = {
      status: 'local_dev' as const,
      isApiConfigured: true,
      authMode: { kind: 'local_dev' as const },
      student: null,
      error: null,
      canRetryRestore: false,
      apiBaseUrl: 'http://localhost:8000',
    };
    const revRuntime: CarentaRuntime = {
      getSnapshot: () => revSnapshot,
      subscribe: () => () => {},
      restore: async () => {},
      signIn: async () => {},
      signOut: async () => {},
      apiClient: {
        getBudgetSummary: jest.fn(async () =>
          stage === 'hydrate'
            ? { data: revSummary(900000, 45000), fromCache: false as const, ledgerRevision: 5 }
            : { data: revSummary(111111, 11111), fromCache: false as const, ledgerRevision: 4 }
        ),
        getActiveGoal: jest.fn(async () => {
          throw new Error('none');
        }),
        listTransactions: jest.fn(async () =>
          stage === 'hydrate'
            ? {
                data: { items: [newerItem], total: 1, total_income: 0, total_expense: 20000 },
                fromCache: false as const,
                ledgerRevision: 5,
              }
            : {
                data: { items: [olderItem], total: 1, total_income: 0, total_expense: 10000 },
                fromCache: false as const,
                ledgerRevision: 4,
              }
        ),
        deleteTransaction: jest.fn(async () => {
          stage = 'stale_delete';
        }),
      } as unknown as CarentaApiClient,
    };

    let ledgerRef3!: ReturnType<typeof useLedger>;
    function RevProbe() {
      const ctx = useLedger();
      ledgerRef3 = ctx;
      return (
        <>
          <Text testID="rev-guard-balance">{String(ctx.availableBalance)}</Text>
          <Text testID="rev-guard-limit">{String(ctx.dailyBudgetLimit)}</Text>
        </>
      );
    }

    await render(
      <AuthProvider runtime={revRuntime}>
        <LedgerProvider>
          <RevProbe />
        </LedgerProvider>
      </AuthProvider>
    );

    await waitFor(() => expect(screen.getByTestId('rev-guard-limit')).toHaveTextContent('45000'));

    await act(async () => {
      await ledgerRef3.deleteTransaction('tx-newer-hydrated');
    });

    // Older rev-4 delete refresh MUST NOT overwrite the rev-5 hydrated snapshot
    expect(screen.getByTestId('rev-guard-limit')).toHaveTextContent('45000');
    expect(screen.getByTestId('rev-guard-balance')).toHaveTextContent('920000');
  });

  it('publishes summary and history immediately when GET /goal returns 503, restarts delete refresh after same-session local save, and patches already-rendered row times after SecureStore recovers', async () => {
    clearTxTimeOverridesForTest();
    const rowWithSavedTime: TransactionResponse = {
      id: 'tx-late-time',
      amount: 35000,
      kind: 'expense',
      category: 'food',
      date: '2026-12-06',
      note: 'Bún riêu',
      idempotency_key: 'late-time-1',
      created_at: '2026-12-06T05:00:00Z', // UTC+7 => 12:00 fallback
    };
    const manualSaveTx: TransactionResponse = {
      id: 'tx-manual-concurrent',
      amount: 20000,
      kind: 'expense',
      category: 'food',
      date: '2026-12-06',
      note: 'Trà chanh',
      idempotency_key: 'manual-concurrent-1',
      created_at: '2026-12-06T06:00:00Z',
    };
    const otherDeviceIncome: TransactionResponse = {
      id: 'tx-other-device-inc',
      amount: 100000,
      kind: 'income',
      category: 'other',
      date: '2026-12-06',
      note: 'Hoàn tiền',
      idempotency_key: 'other-inc-1',
      created_at: '2026-12-06T06:10:00Z',
    };

    const backing = new Map<string, string>([
      ['carenta.ledger.txTimeOverrides.v1', JSON.stringify({ 'tx-late-time': '08:15' })],
    ]);
    let failSecureRead = true;
    const getSpy = jest.spyOn(SecureStore, 'getItemAsync').mockImplementation(async (key: string) => {
      if (failSecureRead) {
        throw new Error('secure storage busy');
      }
      return backing.get(key) ?? null;
    });

    const baseSummary: BudgetSummaryResponse = {
      cash: 465000,
      total_income: 0,
      total_expense: 35000,
      unpaid_commitments: 0,
      savings_allocated: 0,
      savings_reserved: 0,
      protected: 0,
      safe_to_spend: 465000,
      funding_shortfall: 0,
      days_remaining: 20,
      daily_budget: 23250,
      spent_today: 35000,
      remaining_today: 0,
      is_overspent_today: false,
      overspent_amount_today: 0,
      subsequent_daily_budget: 23250,
      is_period_exhausted: false,
      engine: 'deterministic_zero_llm_math',
    };

    let goalCalls = 0;
    let resolveDelayedGoal!: (val: {
      data: {
        id: string;
        title: string;
        target_amount: number;
        deadline: string;
        allocated_amount: number;
        remaining_target: number;
        saving_days: number;
        suggested_daily_saving: number;
        status: 'on_track';
        is_completed: boolean;
        created_at: string;
      };
      fromCache: false;
      ledgerRevision: number;
    }) => void;
    const getActiveGoal = jest.fn(async () => {
      goalCalls += 1;
      if (goalCalls === 1) {
        throw new ApiError({
          code: 'SERVER_ERROR',
          message: 'Goal service 503',
          status: 503,
          retryable: true,
        });
      }
      return new Promise<{
        data: {
          id: string;
          title: string;
          target_amount: number;
          deadline: string;
          allocated_amount: number;
          remaining_target: number;
          saving_days: number;
          suggested_daily_saving: number;
          status: 'on_track';
          is_completed: boolean;
          created_at: string;
        };
        fromCache: false;
        ledgerRevision: number;
      }>((resolve) => {
        resolveDelayedGoal = resolve;
      });
    });

    let phase: 'initial' | 'delete_list_fail' | 'recovered' = 'initial';
    let deleteListAttempts = 0;
    const getBudgetSummary = jest.fn(async () => {
      if (phase === 'initial') {
        return { data: baseSummary, fromCache: false as const, ledgerRevision: 1 };
      }
      return {
        data: { ...baseSummary, cash: 580000, total_income: 100000, total_expense: 20000 },
        fromCache: false as const,
        ledgerRevision: 3,
      };
    });
    const listTransactions = jest.fn(async () => {
      if (phase === 'initial') {
        return {
          data: {
            items: [rowWithSavedTime],
            total: 1,
            total_income: 0,
            total_expense: 35000,
          },
          fromCache: false as const,
          ledgerRevision: 1,
        };
      }
      deleteListAttempts += 1;
      if (deleteListAttempts === 1) {
        throw new Error('list outage during delete');
      }
      return {
        data: {
          items: [manualSaveTx, otherDeviceIncome],
          total: 2,
          total_income: 100000,
          total_expense: 20000,
        },
        fromCache: false as const,
        ledgerRevision: 3,
      };
    });

    let ledgerRef4!: ReturnType<typeof useLedger>;
    function CombinedProbe() {
      const ctx = useLedger();
      ledgerRef4 = ctx;
      const target = ctx.historyTransactions.find((t) => t.id === 'tx-late-time');
      return (
        <>
          <Text testID="c-balance">{String(ctx.availableBalance)}</Text>
          <Text testID="c-count">{String(ctx.transactions.length)}</Text>
          <Text testID="c-hist-count">{String(ctx.historyTransactions.length)}</Text>
          <Text testID="c-goal">{ctx.onboardingProfile?.goal.title ?? 'pending'}</Text>
          <Text testID="c-time">{target?.time ?? 'none'}</Text>
        </>
      );
    }

    const snap4 = {
      status: 'local_dev' as const,
      isApiConfigured: true,
      authMode: { kind: 'local_dev' as const },
      student: null,
      error: null,
      canRetryRestore: false,
      apiBaseUrl: 'http://localhost:8000',
    };
    const runtime4: CarentaRuntime = {
      getSnapshot: () => snap4,
      subscribe: () => () => {},
      restore: async () => {},
      signIn: async () => {},
      signOut: async () => {},
      apiClient: {
        getBudgetSummary,
        getActiveGoal,
        listTransactions,
        deleteTransaction: jest.fn(async () => {
          phase = 'delete_list_fail';
        }),
      } as unknown as CarentaApiClient,
    };

    try {
      const rendered4 = await render(
        <AuthProvider runtime={runtime4}>
          <LedgerProvider>
            <CombinedProbe />
          </LedgerProvider>
        </AuthProvider>
      );

      // Summary and history publish immediately even while GET /goal returned 503 and later retry is still pending
      await waitFor(() => {
        expect(screen.getByTestId('c-balance')).toHaveTextContent('465000');
        expect(screen.getByTestId('c-count')).toHaveTextContent('1');
        expect(screen.getByTestId('c-time')).toHaveTextContent('12:00');
        expect(screen.getByTestId('c-goal')).toHaveTextContent('pending');
      });

      // Goal retry and SecureStore retry both succeed cleanly without rerunning full hydration
      failSecureRead = false;
      await waitFor(() => expect(resolveDelayedGoal).toBeDefined());
      await act(async () => {
        resolveDelayedGoal({
          data: {
            id: 'goal-delayed',
            title: 'Xe đạp',
            target_amount: 5000000,
            deadline: '2026-12-30',
            allocated_amount: 100000,
            remaining_target: 4900000,
            saving_days: 20,
            suggested_daily_saving: 245000,
            status: 'on_track',
            is_completed: false,
            created_at: '2026-12-01T00:00:00Z',
          },
          fromCache: false,
          ledgerRevision: 1,
        });
      });
      await waitFor(() => {
        expect(screen.getByTestId('c-goal')).toHaveTextContent('Xe đạp');
        expect(screen.getByTestId('c-time')).toHaveTextContent('08:15');
      });
      expect(listTransactions).toHaveBeenCalledTimes(1);

      // Delete hits failed list, then user performs local save before retry fires ->
      // restarted bounded read with new sequence pulls in otherDeviceIncome + manualSaveTx
      await act(async () => {
        await ledgerRef4.deleteTransaction('tx-late-time');
        ledgerRef4.addConfirmedExpense(manualSaveTx);
      });

      await waitFor(() => {
        expect(screen.getByTestId('c-hist-count')).toHaveTextContent('2');
        expect(screen.getByTestId('c-balance')).toHaveTextContent('580000');
      });
      await rendered4.unmount();
    } finally {
      getSpy.mockRestore();
      clearTxTimeOverridesForTest();
    }
  });

  it('discards delayed goal retry when applyOnboardingProfile writes first, and reconciles delete refresh across hydration publish without applying older revisions', async () => {
    // 1. Profile-write generation guard in retryGoalOnly
    let goalCalls = 0;
    let resolveDelayedGoal!: (val: {
      data: {
        id: string;
        title: string;
        target_amount: number;
        deadline: string;
        allocated_amount: number;
        remaining_target: number;
        saving_days: number;
        suggested_daily_saving: number;
        status: 'on_track';
        is_completed: boolean;
        created_at: string;
      };
      fromCache: false;
      ledgerRevision: number;
    }) => void;

    const getActiveGoal = jest.fn(async () => {
      goalCalls += 1;
      if (goalCalls === 1) {
        throw new ApiError({
          code: 'SERVER_ERROR',
          message: 'Goal 503',
          status: 503,
          retryable: true,
        });
      }
      return new Promise<{
        data: {
          id: string;
          title: string;
          target_amount: number;
          deadline: string;
          allocated_amount: number;
          remaining_target: number;
          saving_days: number;
          suggested_daily_saving: number;
          status: 'on_track';
          is_completed: boolean;
          created_at: string;
        };
        fromCache: false;
        ledgerRevision: number;
      }>((resolve) => {
        resolveDelayedGoal = resolve;
      });
    });

    const summaryBase: BudgetSummaryResponse = {
      cash: 500000,
      total_income: 0,
      total_expense: 0,
      unpaid_commitments: 0,
      savings_allocated: 0,
      savings_reserved: 0,
      protected: 0,
      safe_to_spend: 500000,
      funding_shortfall: 0,
      days_remaining: 20,
      daily_budget: 25000,
      spent_today: 0,
      remaining_today: 0,
      is_overspent_today: false,
      overspent_amount_today: 0,
      subsequent_daily_budget: 25000,
      is_period_exhausted: false,
      engine: 'deterministic_zero_llm_math',
    };

    let ledgerRefA!: ReturnType<typeof useLedger>;
    function GoalGuardProbe() {
      const ctx = useLedger();
      ledgerRefA = ctx;
      return <Text testID="guard-goal-title">{ctx.onboardingProfile?.goal.title ?? 'none'}</Text>;
    }

    const goalGuardSnap = {
      status: 'local_dev' as const,
      isApiConfigured: true,
      authMode: { kind: 'local_dev' as const },
      student: null,
      error: null,
      canRetryRestore: false,
      apiBaseUrl: 'http://localhost:8000',
    };
    const goalGuardRuntime: CarentaRuntime = {
      getSnapshot: () => goalGuardSnap,
      subscribe: () => () => {},
      restore: async () => {},
      signIn: async () => {},
      signOut: async () => {},
      apiClient: {
        getBudgetSummary: jest.fn(async () => ({
          data: summaryBase,
          fromCache: false as const,
          ledgerRevision: 1,
        })),
        getActiveGoal,
        listTransactions: jest.fn(async () => ({
          data: { items: [], total: 0, total_income: 0, total_expense: 0 },
          fromCache: false as const,
          ledgerRevision: 1,
        })),
        configureBudget: jest.fn(async () => summaryBase),
        createGoal: jest.fn(async () => ({
          id: 'goal-new',
          title: 'Laptop mới',
          target_amount: 10000000,
          deadline: '2026-12-30',
          allocated_amount: 0,
          remaining_target: 10000000,
          saving_days: 24,
          suggested_daily_saving: 416667,
          status: 'on_track' as const,
          is_completed: false,
          created_at: '2026-12-06T00:00:00Z',
        })),
      } as unknown as CarentaApiClient,
    };

    const goalRender = await render(
      <AuthProvider runtime={goalGuardRuntime}>
        <LedgerProvider>
          <GoalGuardProbe />
        </LedgerProvider>
      </AuthProvider>
    );

    await waitFor(() => expect(resolveDelayedGoal).toBeDefined());

    // Onboarding save writes a new profile before delayed goal retry settles
    await act(async () => {
      await ledgerRefA.applyOnboardingProfile(
        {
          monthlyAllowanceVnd: 6000000,
          commitments: [],
          goal: {
            title: 'Laptop mới',
            targetVnd: 10000000,
            deadline: '2026-12-30',
            initialSavedVnd: 0,
          },
          completedAt: '2026-12-06T00:00:00Z',
        },
        '2026-12-06'
      );
    });
    expect(screen.getByTestId('guard-goal-title')).toHaveTextContent('Laptop mới');

    await act(async () => {
      resolveDelayedGoal({
        data: {
          id: 'goal-stale',
          title: 'Mục tiêu cũ',
          target_amount: 1000000,
          deadline: '2026-12-20',
          allocated_amount: 0,
          remaining_target: 1000000,
          saving_days: 14,
          suggested_daily_saving: 71429,
          status: 'on_track',
          is_completed: false,
          created_at: '2026-12-01T00:00:00Z',
        },
        fromCache: false,
        ledgerRevision: 1,
      });
    });
    expect(screen.getByTestId('guard-goal-title')).toHaveTextContent('Laptop mới');
    await goalRender.unmount();

    // 2. Delete refresh during hydration publish: reschedules bounded read and rejects stale revision
    let hydrationSummaryAttempt = 0;
    let resolveHydrationRetry!: (val: {
      data: BudgetSummaryResponse;
      fromCache: false;
      ledgerRevision: number;
    }) => void;
    let resolveDeleteRefreshSummary!: (val: {
      data: BudgetSummaryResponse;
      fromCache: false;
      ledgerRevision: number;
    }) => void;
    let resolveReplacementSummary!: (val: {
      data: BudgetSummaryResponse;
      fromCache: false;
      ledgerRevision: number;
    }) => void;
    let deleteSummaryCalls = 0;

    const txKept: TransactionResponse = {
      id: 'tx-kept',
      amount: 15000,
      kind: 'expense',
      category: 'food',
      date: '2026-12-06',
      note: 'Trà sữa',
      idempotency_key: 'k-kept',
      created_at: '2026-12-06T03:00:00Z',
    };
    const txDeleted: TransactionResponse = {
      id: 'tx-del-race',
      amount: 25000,
      kind: 'expense',
      category: 'food',
      date: '2026-12-06',
      note: 'Xóa giữa chừng',
      idempotency_key: 'k-del-race',
      created_at: '2026-12-06T04:00:00Z',
    };

    let deletedTriggered = false;
    let listCallsAfterDelete = 0;
    let staleDeleteStage = false;
    const getBudgetSummaryRace = jest.fn(async () => {
      if (staleDeleteStage) {
        return {
          data: { ...summaryBase, cash: 300000, daily_budget: 15000 },
          fromCache: false as const,
          ledgerRevision: 3,
        };
      }
      if (!deletedTriggered) {
        hydrationSummaryAttempt += 1;
        if (hydrationSummaryAttempt === 1) {
          // Cause initial hydration mismatch with listTransactions rev=2 so hydration retries once
          return {
            data: { ...summaryBase, cash: 500000, daily_budget: 25000 },
            fromCache: false as const,
            ledgerRevision: 1,
          };
        }
        return new Promise<{
          data: BudgetSummaryResponse;
          fromCache: false;
          ledgerRevision: number;
        }>((resolve) => {
          resolveHydrationRetry = resolve;
        });
      }
      deleteSummaryCalls += 1;
      if (deleteSummaryCalls === 1) {
        return new Promise<{
          data: BudgetSummaryResponse;
          fromCache: false;
          ledgerRevision: number;
        }>((resolve) => {
          resolveDeleteRefreshSummary = resolve;
        });
      }
      if (deleteSummaryCalls === 2) {
        // Hydrate attempt 2 publishes rev=3 while deleteRefresh is still pending
        return {
          data: { ...summaryBase, cash: 460000, daily_budget: 23000 },
          fromCache: false as const,
          ledgerRevision: 3,
        };
      }
      return new Promise<{
        data: BudgetSummaryResponse;
        fromCache: false;
        ledgerRevision: number;
      }>((resolve) => {
        resolveReplacementSummary = resolve;
      });
    });

    const listTransactionsRace = jest.fn(async () => {
      if (staleDeleteStage) {
        return {
          data: { items: [], total: 0, total_income: 0, total_expense: 0 },
          fromCache: false as const,
          ledgerRevision: 3,
        };
      }
      if (!deletedTriggered) {
        return {
          data: { items: [txKept, txDeleted], total: 2, total_income: 0, total_expense: 40000 },
          fromCache: false as const,
          ledgerRevision: 2,
        };
      }
      listCallsAfterDelete += 1;
      if (listCallsAfterDelete === 1) {
        return {
          data: { items: [txKept], total: 1, total_income: 0, total_expense: 15000 },
          fromCache: false as const,
          ledgerRevision: 3,
        };
      }
      if (listCallsAfterDelete === 2) {
        return {
          data: { items: [txKept], total: 1, total_income: 0, total_expense: 15000 },
          fromCache: false as const,
          ledgerRevision: 3,
        };
      }
      return {
        data: { items: [txKept], total: 1, total_income: 0, total_expense: 15000 },
        fromCache: false as const,
        ledgerRevision: 4,
      };
    });

    let ledgerRefB!: ReturnType<typeof useLedger>;
    function HydrationDeleteProbe() {
      const ctx = useLedger();
      ledgerRefB = ctx;
      return (
        <>
          <Text testID="hd-balance">{String(ctx.availableBalance)}</Text>
          <Text testID="hd-limit">{String(ctx.dailyBudgetLimit)}</Text>
          <Text testID="hd-count">{String(ctx.historyTransactions.length)}</Text>
        </>
      );
    }

    const hdSnap = {
      status: 'local_dev' as const,
      isApiConfigured: true,
      authMode: { kind: 'local_dev' as const },
      student: null,
      error: null,
      canRetryRestore: false,
      apiBaseUrl: 'http://localhost:8000',
    };
    const hdRuntime: CarentaRuntime = {
      getSnapshot: () => hdSnap,
      subscribe: () => () => {},
      restore: async () => {},
      signIn: async () => {},
      signOut: async () => {},
      apiClient: {
        getBudgetSummary: getBudgetSummaryRace,
        listTransactions: listTransactionsRace,
        deleteTransaction: jest.fn(async () => {
          deletedTriggered = true;
        }),
      } as unknown as CarentaApiClient,
    };

    const hdRender = await render(
      <AuthProvider runtime={hdRuntime}>
        <LedgerProvider>
          <HydrationDeleteProbe />
        </LedgerProvider>
      </AuthProvider>
    );

    await waitFor(() => expect(resolveHydrationRetry).toBeDefined());

    let deletePromise!: Promise<unknown>;
    await act(async () => {
      deletePromise = ledgerRefB.deleteTransaction('tx-del-race');
    });
    await waitFor(() => expect(resolveDeleteRefreshSummary).toBeDefined());

    // Hydration retries after delete's mutation seq bump and publishes rev=3 while delete refresh is pending
    await act(async () => {
      resolveHydrationRetry({
        data: { ...summaryBase, cash: 460000, daily_budget: 23000 },
        fromCache: false,
        ledgerRevision: 2,
      });
    });

    await waitFor(() => expect(screen.getByTestId('hd-balance')).toHaveTextContent('460000'));

    // Pending delete refresh resolves with matching summary & list rev=3 (no revision mismatch),
    // but hydrationPublishSeqRef changed -> schedules replacement read without overwriting rev=3 hydration state
    await act(async () => {
      resolveDeleteRefreshSummary({
        data: { ...summaryBase, cash: 400000, daily_budget: 20000 },
        fromCache: false,
        ledgerRevision: 3,
      });
      await deletePromise;
    });

    await waitFor(() => expect(resolveReplacementSummary).toBeDefined());
    expect(screen.getByTestId('hd-balance')).toHaveTextContent('460000');
    expect(screen.getByTestId('hd-limit')).toHaveTextContent('23000');

    await act(async () => {
      resolveReplacementSummary({
        data: { ...summaryBase, cash: 485000, daily_budget: 24250 },
        fromCache: false,
        ledgerRevision: 4,
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId('hd-balance')).toHaveTextContent('485000');
      expect(screen.getByTestId('hd-limit')).toHaveTextContent('24250');
      expect(screen.getByTestId('hd-count')).toHaveTextContent('1');
    });

    // Older refresh (rev=3 < published rev=4) is never applied (optimistic local removal leaves 500000, not 300000, and limit stays 24250)
    staleDeleteStage = true;
    await act(async () => {
      await ledgerRefB.deleteTransaction('tx-kept');
    });
    expect(screen.getByTestId('hd-balance')).toHaveTextContent('500000');
    expect(screen.getByTestId('hd-limit')).toHaveTextContent('24250');
    await hdRender.unmount();
  });
});
