import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';
import { Alert, Text } from 'react-native';
import type { BudgetSummaryResponse, TransactionResponse } from '../src/api/contracts';
import { ApiError } from '../src/api/errors';
import { AuthProvider } from '../src/auth/AuthContext';
import { LedgerProvider, resolveCategoryId, useLedger } from '../src/context/LedgerContext';
import { clearTxTimeOverridesForTest } from '../src/ledger/txTimeStore';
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

    // Save explicit time override for tx-exp-1 and confirm it persists across remount
    await act(async () => {
      ledgerRef.addConfirmedExpense(expenseTx, { time: '08:15' });
    });
    expect(screen.getByTestId('inc-exp-time')).toHaveTextContent('08:15');

    await rendered.unmount();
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
});
