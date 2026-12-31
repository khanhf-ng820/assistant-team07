import React from 'react';
import { act, render, waitFor } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import type { BudgetSummaryResponse, TransactionResponse } from '../src/api/contracts';
import { ApiError } from '../src/api/errors';
import { AuthProvider } from '../src/auth/AuthContext';
import { LedgerProvider, useLedger } from '../src/context/LedgerContext';
import type { AuthSnapshot, CarentaApiClient, CarentaRuntime } from '../src/runtime/carentaRuntime';

const TODAY = '2026-12-30';

function makeSummary(extra: Partial<BudgetSummaryResponse> = {}): BudgetSummaryResponse {
  return {
    cash: 3_000_000,
    total_income: 3_000_000,
    total_expense: 0,
    unpaid_commitments: 0,
    savings_allocated: 0,
    savings_reserved: 0,
    protected: 0,
    safe_to_spend: 3_000_000,
    funding_shortfall: 0,
    days_remaining: 10,
    daily_budget: 300_000,
    spent_today: 0,
    remaining_today: 300_000,
    is_overspent_today: false,
    overspent_amount_today: 0,
    subsequent_daily_budget: 300_000,
    is_period_exhausted: false,
    engine: 'deterministic',
    ...extra,
  };
}

function makeRuntime(apiClient: CarentaApiClient): CarentaRuntime {
  const snapshot: AuthSnapshot = {
    isApiConfigured: true,
    status: 'authenticated',
    error: null,
    canRetryRestore: false,
    student: {
      id: 'student-1',
      email: 'sv@example.com',
      role: 'authenticated',
      authMode: 'supabase_jwt',
    },
  } as unknown as AuthSnapshot;
  return {
    apiClient,
    getSnapshot: () => snapshot,
    restore: async () => {},
    signIn: async () => {},
    signOut: async () => {},
    subscribe: () => () => {},
  } as unknown as CarentaRuntime;
}

function makeApiMocks() {
  let summaryState = makeSummary();
  let itemsState: TransactionResponse[] = [];
  let revision = 1;
  let nextSummaryError: Error | null = null;
  let nextListError: Error | null = null;

  const apiClient = {
    getBudgetSummary: jest.fn(async () => {
      if (nextSummaryError) {
        const err = nextSummaryError;
        nextSummaryError = null;
        throw err;
      }
      return { data: summaryState, fromCache: false as const, ledgerRevision: revision };
    }),
    getActiveGoal: jest.fn(async () => {
      throw new ApiError({
        code: 'NOT_FOUND',
        message: 'none',
        status: 404,
        retryable: false,
        ledgerRevision: revision,
      });
    }),
    listTransactions: jest.fn(async () => {
      if (nextListError) {
        const err = nextListError;
        nextListError = null;
        throw err;
      }
      const totalExpense = itemsState
        .filter((item) => item.kind === 'expense')
        .reduce((sum, item) => sum + item.amount, 0);
      return {
        data: {
          items: itemsState,
          total: itemsState.length,
          total_income: 3_000_000,
          total_expense: totalExpense,
        },
        fromCache: false as const,
        ledgerRevision: revision,
      };
    }),
  } as unknown as CarentaApiClient & {
    getBudgetSummary: jest.Mock;
    getActiveGoal: jest.Mock;
    listTransactions: jest.Mock;
  };

  return {
    apiClient,
    setServerState(nextSummary: BudgetSummaryResponse, nextItems: TransactionResponse[], nextRev: number) {
      summaryState = nextSummary;
      itemsState = nextItems;
      revision = nextRev;
    },
    failNextForeground(err: Error) {
      nextSummaryError = err;
      nextListError = err;
    },
  };
}

const savedBackgroundTx: TransactionResponse = {
  id: 'tx-bg-1',
  kind: 'expense',
  amount: 45_000,
  category: 'food',
  date: TODAY,
  note: 'Highlands Coffee',
  idempotency_key: 'notif-momo-0123456789abcdef',
  created_at: `${TODAY}T02:30:00.000Z`,
};

describe('LedgerProvider foreground refresh', () => {
  let appStateListener: ((state: AppStateStatus) => void) | null = null;
  let originalCurrentState: string | null | undefined;
  let addEventListenerSpy: jest.SpyInstance;

  beforeEach(() => {
    appStateListener = null;
    originalCurrentState = AppState.currentState;
    Object.defineProperty(AppState, 'currentState', {
      configurable: true,
      writable: true,
      value: 'active',
    });
    addEventListenerSpy = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_event, listener) => {
        appStateListener = listener as (state: AppStateStatus) => void;
        return { remove: jest.fn() };
      });
  });

  afterEach(() => {
    addEventListenerSpy.mockRestore();
    Object.defineProperty(AppState, 'currentState', {
      configurable: true,
      writable: true,
      value: originalCurrentState,
    });
  });

  function emitAppState(nextState: AppStateStatus) {
    Object.defineProperty(AppState, 'currentState', {
      configurable: true,
      writable: true,
      value: nextState,
    });
    appStateListener?.(nextState);
  }

  it('reloads transactions and budget totals when returning from background to active', async () => {
    const mock = makeApiMocks();
    const runtime = makeRuntime(mock.apiClient);
    let latestLedger!: ReturnType<typeof useLedger>;

    function Probe() {
      latestLedger = useLedger();
      return null;
    }

    render(
      <AuthProvider runtime={runtime}>
        <LedgerProvider initialDate={TODAY}>
          <Probe />
        </LedgerProvider>
      </AuthProvider>
    );

    await waitFor(() => {
      expect(mock.apiClient.getBudgetSummary).toHaveBeenCalledTimes(1);
      expect(mock.apiClient.listTransactions).toHaveBeenCalledTimes(1);
    });
    expect(latestLedger.transactions).toHaveLength(0);
    expect(latestLedger.budgetSummary?.spent_today).toBe(0);

    // Background 1-tap `Xác nhận` persists a transaction while the app is backgrounded.
    mock.setServerState(
      makeSummary({
        cash: 2_955_000,
        total_expense: 45_000,
        safe_to_spend: 2_955_000,
        daily_budget: 295_500,
        spent_today: 45_000,
        remaining_today: 250_500,
      }),
      [savedBackgroundTx],
      2
    );

    // Active -> background must not trigger a reload.
    await act(async () => {
      emitAppState('background');
    });
    expect(mock.apiClient.getBudgetSummary).toHaveBeenCalledTimes(1);
    expect(mock.apiClient.listTransactions).toHaveBeenCalledTimes(1);

    // Background -> active must reload ledger and expose the new transaction & totals.
    await act(async () => {
      emitAppState('active');
    });

    await waitFor(() => {
      expect(mock.apiClient.getBudgetSummary).toHaveBeenCalledTimes(2);
      expect(mock.apiClient.listTransactions).toHaveBeenCalledTimes(2);
      expect(latestLedger.transactions).toHaveLength(1);
    });
    expect(latestLedger.transactions[0]?.id).toBe('tx-bg-1');
    expect(latestLedger.transactions[0]?.amount).toBe(45_000);
    expect(latestLedger.budgetSummary?.spent_today).toBe(45_000);
    expect(latestLedger.budgetSummary?.cash).toBe(2_955_000);
    expect(latestLedger.dailyBudgetLimit).toBe(295_500);
  });

  it('reloads when returning from inactive to active', async () => {
    const mock = makeApiMocks();
    const runtime = makeRuntime(mock.apiClient);
    let latestLedger!: ReturnType<typeof useLedger>;

    function Probe() {
      latestLedger = useLedger();
      return null;
    }

    render(
      <AuthProvider runtime={runtime}>
        <LedgerProvider initialDate={TODAY}>
          <Probe />
        </LedgerProvider>
      </AuthProvider>
    );

    await waitFor(() => {
      expect(mock.apiClient.listTransactions).toHaveBeenCalledTimes(1);
    });

    mock.setServerState(
      makeSummary({
        cash: 2_955_000,
        total_expense: 45_000,
        safe_to_spend: 2_955_000,
        daily_budget: 295_500,
        spent_today: 45_000,
        remaining_today: 250_500,
      }),
      [savedBackgroundTx],
      2
    );

    await act(async () => {
      emitAppState('inactive');
      emitAppState('active');
    });

    await waitFor(() => {
      expect(mock.apiClient.listTransactions).toHaveBeenCalledTimes(2);
      expect(latestLedger.transactions).toHaveLength(1);
    });
  });

  it('preserves existing in-memory state when a foreground refresh fails transiently', async () => {
    const mock = makeApiMocks();
    mock.setServerState(
      makeSummary({
        cash: 2_955_000,
        total_expense: 45_000,
        safe_to_spend: 2_955_000,
        daily_budget: 295_500,
        spent_today: 45_000,
        remaining_today: 250_500,
      }),
      [savedBackgroundTx],
      1
    );
    const runtime = makeRuntime(mock.apiClient);
    let latestLedger!: ReturnType<typeof useLedger>;

    function Probe() {
      latestLedger = useLedger();
      return null;
    }

    render(
      <AuthProvider runtime={runtime}>
        <LedgerProvider initialDate={TODAY}>
          <Probe />
        </LedgerProvider>
      </AuthProvider>
    );

    await waitFor(() => {
      expect(latestLedger.transactions).toHaveLength(1);
    });

    mock.failNextForeground(
      new ApiError({
        code: 'NETWORK_UNAVAILABLE',
        message: 'offline',
        retryable: false,
        userMessage: 'Mất mạng.',
      })
    );

    await act(async () => {
      emitAppState('background');
      emitAppState('active');
    });

    await waitFor(() => {
      expect(mock.apiClient.getBudgetSummary).toHaveBeenCalledTimes(2);
    });

    expect(latestLedger.transactions).toHaveLength(1);
    expect(latestLedger.transactions[0]?.id).toBe('tx-bg-1');
    expect(latestLedger.budgetSyncError).toBeNull();
    expect(latestLedger.isOfflineFallback).toBe(false);
    expect(latestLedger.isHydratingBudget).toBe(false);
  });
});
