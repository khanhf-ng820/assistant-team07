import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Pressable, Text } from 'react-native';
import * as Reanimated from 'react-native-reanimated';
import { PiggyBankScreen } from '../src/components/PiggyBankScreen';
import { PiggyIllustration, pigWaterPath } from '../src/components/PiggyIllustration';
import { AuthProvider } from '../src/auth/AuthContext';
import { newFixedItem } from '../src/planner/fixedItems';
import { LedgerProvider, useLedger } from '../src/context/LedgerContext';
import type { BudgetSummaryResponse, GoalResponse } from '../src/api/contracts';
import { ApiError } from '../src/api/errors';
import type { CarentaApiClient, CarentaRuntime } from '../src/runtime/carentaRuntime';

const today = '2026-07-12';

function makeSummary(overrides: Partial<BudgetSummaryResponse> = {}): BudgetSummaryResponse {
  return {
    cash: 3_000_000,
    total_income: 3_000_000,
    total_expense: 100_000,
    unpaid_commitments: 500_000,
    savings_allocated: 1_000_000,
    savings_reserved: 200_000,
    protected: 1_700_000,
    safe_to_spend: 1_300_000,
    funding_shortfall: 0,
    days_remaining: 20,
    daily_budget: 70_000,
    spent_today: 100_000,
    remaining_today: -30_000,
    is_overspent_today: true,
    overspent_amount_today: 30_000,
    subsequent_daily_budget: 68_421,
    is_period_exhausted: false,
    engine: 'deterministic',
    ...overrides,
  };
}

function makeGoal(overrides: Partial<GoalResponse> = {}): GoalResponse {
  return {
    id: 'goal-1',
    title: 'Quỹ dự phòng',
    target_amount: 2_000_000,
    deadline: '2026-08-11',
    allocated_amount: 1_000_000,
    remaining_target: 1_000_000,
    saving_days: 30,
    suggested_daily_saving: 33_334,
    status: 'on_track',
    is_completed: false,
    created_at: '2026-07-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeRuntime(apiOverrides: Partial<CarentaApiClient> = {}): CarentaRuntime {
  const apiClient = {
    getBudgetSummary: jest.fn(async () => ({
      data: makeSummary(),
      fromCache: false as const,
      ledgerRevision: 1,
    })),
    getActiveGoal: jest.fn(async () => ({
      data: makeGoal(),
      fromCache: false as const,
      ledgerRevision: 1,
    })),
    listTransactions: jest.fn(async () => ({
      data: { items: [], total: 0, total_income: 0, total_expense: 0 },
      fromCache: false as const,
      ledgerRevision: 1,
    })),
    setActiveGoal: jest.fn(async (payload) =>
      makeGoal({
        title: payload.title,
        target_amount: payload.target_amount,
        deadline: payload.deadline,
        allocated_amount: 0,
        remaining_target: payload.target_amount,
      })
    ),
    updateActiveGoal: jest.fn(async (payload) =>
      makeGoal({
        title: payload.title ?? 'Quỹ dự phòng',
        target_amount: payload.target_amount ?? 2_000_000,
        deadline: payload.deadline ?? '2026-08-11',
      })
    ),
    allocateToActiveGoal: jest.fn(async (payload) =>
      makeGoal({
        allocated_amount: 1_000_000 + payload.amount,
        remaining_target: Math.max(0, 1_000_000 - payload.amount),
      })
    ),
    ...apiOverrides,
  } as unknown as CarentaApiClient;

  const snapshot = {
    isApiConfigured: true,
    status: 'authenticated' as const,
    student: {
      id: 'student-1',
      email: 'sv@example.com',
      role: 'authenticated',
      authMode: 'supabase_jwt' as const,
    },
    error: null,
    canRetryRestore: false,
  };

  return {
    config: { apiBaseUrl: 'http://localhost:8000', isConfigured: true },
    apiClient,
    getSnapshot: () => snapshot,
    subscribe: () => () => undefined,
    restore: async () => undefined,
    initialize: async () => undefined,
    retryRestore: async () => undefined,
    signIn: async () => ({ ok: true as const }),
    signUp: async () => ({ ok: true as const }),
    signOut: async () => undefined,
    enterLocalDev: async () => undefined,
  } as unknown as CarentaRuntime;
}

function CrossTabActions() {
  const { addTransaction } = useLedger();
  return (
    <>
      <Pressable
        testID="mock-log-expense"
        onPress={() =>
          addTransaction({
            amount: 50_000,
            kind: 'expense',
            categoryId: 'food',
            note: 'Cơm trưa',
            date: today,
            time: '12:00',
          })
        }
      >
        <Text>Log Expense</Text>
      </Pressable>
      <Pressable
        testID="mock-log-income"
        onPress={() =>
          addTransaction({
            amount: 200_000,
            kind: 'income',
            categoryId: 'other',
            note: 'Trợ cấp thêm',
            date: today,
            time: '13:00',
          })
        }
      >
        <Text>Log Income</Text>
      </Pressable>
    </>
  );
}

function RefreshAction() {
  const { refreshBudgetAndGoal } = useLedger();
  return (
    <Pressable testID="mock-refresh" onPress={() => void refreshBudgetAndGoal()}>
      <Text>Refresh</Text>
    </Pressable>
  );
}

function DirectMutationGuards({
  onResult,
}: {
  onResult: (label: string, ok: boolean) => void;
}) {
  const { saveActiveGoal, allocateToActiveGoal } = useLedger();
  return (
    <>
      <Pressable
        testID="mock-direct-save-goal"
        onPress={() => {
          void saveActiveGoal(
            { title: 'Should block', targetVnd: 2_000_000, deadline: '2026-09-10' },
            today
          ).then((res) => onResult('save', res.ok));
        }}
      >
        <Text>Direct Save</Text>
      </Pressable>
      <Pressable
        testID="mock-direct-allocate"
        onPress={() => {
          void allocateToActiveGoal(100_000, today).then((res) => onResult('allocate', res.ok));
        }}
      >
        <Text>Direct Allocate</Text>
      </Pressable>
    </>
  );
}

describe('PiggyBankScreen (live LedgerContext integration)', () => {
  it('keeps the liquid inside the empty and full bounds and moves the intermediate surface', () => {
    expect(pigWaterPath(0, 0)).toMatch(/^M20 74 /);
    expect(pigWaterPath(100, 0)).toMatch(/^M20 14 /);
    expect(pigWaterPath(50, 0)).not.toBe(pigWaterPath(50, Math.PI));
  });

  it('renders live server metrics and everything the jar protects without demo data or fake history', async () => {
    const runtime = makeRuntime();
    await render(
      <AuthProvider runtime={runtime}>
        <LedgerProvider initialDate={today} initialTransactions={[]}>
          <PiggyBankScreen today={today} />
        </LedgerProvider>
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Quỹ dự phòng')).toBeVisible();
    });

    expect(screen.getByRole('header', { name: 'Tiết kiệm cùng heo đất' })).toBeVisible();
    expect(screen.queryByText(/Dữ liệu mẫu/i)).toBeNull();
    expect(screen.queryByText('Lịch sử đút heo')).toBeNull();
    expect(screen.queryByText('Rút heo')).toBeNull();
    expect(screen.getByRole('progressbar')).toHaveAccessibilityValue({ min: 0, max: 100, now: 50 });
    expect(screen.getByLabelText('Tiền còn lại (Safe-to-Spend): 1.300.000 ₫')).toBeVisible();
    expect(screen.getByLabelText('Tiền đã chi hôm nay: 100.000 ₫')).toBeVisible();
    expect(screen.getByLabelText('Hạn mức trong ngày: 70.000 ₫')).toBeVisible();
    expect(screen.getByTestId('piggy-protected-total')).toHaveTextContent('1.700.000 ₫');
    expect(screen.getByText(/Tiết kiệm 1\.000\.000 ₫ trên mục tiêu/)).toBeVisible();
    expect(screen.getByTestId('piggy-bills')).toHaveTextContent('Khoản cố định chưa trả 500.000 ₫');
    expect(screen.queryByText('Quỹ được bảo vệ')).toBeNull();
  });

  it('updates Safe-to-Spend, spent today, and daily budget immediately when expense or income is logged', async () => {
    const runtime = makeRuntime();
    await render(
      <AuthProvider runtime={runtime}>
        <LedgerProvider initialDate={today} initialTransactions={[]}>
          <CrossTabActions />
          <PiggyBankScreen today={today} />
        </LedgerProvider>
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Tiền còn lại (Safe-to-Spend): 1.300.000 ₫')).toBeVisible();
    });

    await fireEvent.press(screen.getByTestId('mock-log-expense'));
    expect(screen.getByLabelText('Tiền còn lại (Safe-to-Spend): 1.250.000 ₫')).toBeVisible();
    expect(screen.getByLabelText('Tiền đã chi hôm nay: 150.000 ₫')).toBeVisible();
    expect(screen.getByLabelText('Hạn mức trong ngày: 70.000 ₫')).toBeVisible();

    await fireEvent.press(screen.getByTestId('mock-log-income'));
    expect(screen.getByLabelText('Tiền còn lại (Safe-to-Spend): 1.450.000 ₫')).toBeVisible();
    expect(screen.getByLabelText('Hạn mức trong ngày: 80.000 ₫')).toBeVisible();
  });

  it('routes an empty goal to financial setup without writing a goal from Piggy Bank', async () => {
    const setActiveGoal = jest.fn();
    const getActiveGoal = jest.fn(async () => {
      throw new ApiError({
        code: 'NOT_FOUND', status: 404, message: 'No active goal', retryable: false, ledgerRevision: 1,
      });
    });
    const onOpenFinancialSetup = jest.fn();
    const runtime = makeRuntime({ setActiveGoal, getActiveGoal });

    await render(
      <AuthProvider runtime={runtime}>
        <LedgerProvider initialDate={today} initialTransactions={[]}>
          <PiggyBankScreen today={today} onOpenFinancialSetup={onOpenFinancialSetup} />
        </LedgerProvider>
      </AuthProvider>
    );

    await waitFor(() => expect(screen.getByRole('button', { name: 'Mở thiết lập tài chính' })).toBeEnabled());
    await fireEvent.press(screen.getByRole('button', { name: 'Mở thiết lập tài chính' }));
    expect(onOpenFinancialSetup).toHaveBeenCalledTimes(1);
    expect(setActiveGoal).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Lưu mục tiêu' })).toBeNull();
  });

  it('displays the active goal and deadline without any editable goal action', async () => {
    const runtime = makeRuntime({
      getActiveGoal: jest.fn(async () => ({
        data: makeGoal({ deadline: '2026-07-10' }), fromCache: false as const, ledgerRevision: 1,
      })),
    });

    await render(
      <AuthProvider runtime={runtime}>
        <LedgerProvider initialDate={today} initialTransactions={[]}>
          <PiggyBankScreen today={today} />
        </LedgerProvider>
      </AuthProvider>
    );

    await waitFor(() => expect(screen.getByText('Quỹ dự phòng')).toBeVisible());
    expect(screen.getByText(/hạn 10\/07\/2026$/)).toBeVisible();
    expect(screen.getByRole('progressbar')).toHaveAccessibilityValue({ now: 50 });
    expect(screen.queryByRole('button', { name: 'Sửa mục tiêu' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Đặt/Thay đổi mục tiêu' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Đút heo' })).toBeEnabled();
  });

  it('validates "Đút heo" amount against Safe-to-Spend + savings_reserved and recalculates server budget', async () => {
    let summary = makeSummary();
    let goal = makeGoal();
    const allocateToActiveGoal = jest.fn(async ({ amount }) => {
      goal = makeGoal({
        allocated_amount: goal.allocated_amount + amount,
        remaining_target: Math.max(0, goal.target_amount - (goal.allocated_amount + amount)),
      });
      const reservedConsumed = Math.min(amount, summary.savings_reserved);
      const nextReserved = summary.savings_reserved - reservedConsumed;
      const nextAllocated = summary.savings_allocated + amount;
      const nextProtected = summary.unpaid_commitments + nextAllocated + nextReserved;
      const nextSafe = Math.max(0, summary.cash - nextProtected);
      summary = makeSummary({
        savings_allocated: nextAllocated,
        savings_reserved: nextReserved,
        protected: nextProtected,
        safe_to_spend: nextSafe,
        daily_budget: Math.floor((nextSafe + summary.spent_today) / summary.days_remaining),
      });
      return goal;
    });
    const getBudgetSummary = jest.fn(async () => ({
      data: summary,
      fromCache: false as const,
      ledgerRevision: 1,
    }));
    const runtime = makeRuntime({
      allocateToActiveGoal,
      getBudgetSummary,
      getActiveGoal: jest.fn(async () => ({
        data: goal,
        fromCache: false as const,
        ledgerRevision: 1,
      })),
    });

    await render(
      <AuthProvider runtime={runtime}>
        <LedgerProvider initialDate={today} initialTransactions={[]}>
          <PiggyBankScreen today={today} />
        </LedgerProvider>
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Đút heo' })).toBeEnabled();
    });

    await fireEvent.press(screen.getByRole('button', { name: 'Đút heo' }));
    expect(screen.getByText('Khả dụng để đút heo: 1.500.000 ₫')).toBeVisible();

    await fireEvent.changeText(screen.getByLabelText('Số tiền đút heo'), '0');
    expect(screen.getByText('Nhập số tiền nguyên dương hợp lệ (VND).')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Xác nhận đút heo' })).toBeDisabled();

    await fireEvent.changeText(screen.getByLabelText('Số tiền đút heo'), '1600000');
    expect(screen.getByText('Số tiền vượt quá mức khả dụng (1.500.000 ₫).')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Xác nhận đút heo' })).toBeDisabled();

    await fireEvent.changeText(screen.getByLabelText('Số tiền đút heo'), '500000');
    await fireEvent.press(screen.getByRole('button', { name: 'Xác nhận đút heo' }));

    await waitFor(() => {
      expect(allocateToActiveGoal).toHaveBeenCalledWith({ amount: 500_000, idempotency_key: expect.any(String) }, today);
      expect(getBudgetSummary).toHaveBeenCalledWith(
        { today },
        { allowOfflineFallback: false }
      );
      expect(screen.getByText(/Tiết kiệm 1\.500\.000 ₫ trên mục tiêu/)).toBeVisible();
      expect(screen.getByTestId('piggy-protected-total')).toHaveTextContent('2.000.000 ₫');
      expect(screen.getByLabelText('Tiền còn lại (Safe-to-Spend): 1.000.000 ₫')).toBeVisible();
      expect(screen.getByLabelText('Hạn mức trong ngày: 55.000 ₫')).toBeVisible();
    });
  });

  it('blocks "Đút heo" when allocatable pool is 0 VND', async () => {
    const runtime = makeRuntime({
      getBudgetSummary: jest.fn(async () => ({
        data: makeSummary({
          cash: 1_500_000,
          unpaid_commitments: 500_000,
          savings_allocated: 1_000_000,
          savings_reserved: 0,
          protected: 1_500_000,
          safe_to_spend: 0,
          daily_budget: 0,
        }),
        fromCache: false as const,
        ledgerRevision: 1,
      })),
    });

    await render(
      <AuthProvider runtime={runtime}>
        <LedgerProvider initialDate={today} initialTransactions={[]}>
          <PiggyBankScreen today={today} />
        </LedgerProvider>
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Đút heo' })).toBeEnabled();
    });

    await fireEvent.press(screen.getByRole('button', { name: 'Đút heo' }));
    expect(screen.getByText('Hiện không còn tiền khả dụng (0 ₫) để đút heo.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Xác nhận đút heo' })).toBeDisabled();
  });

  it('shows completed badge when allocated_amount >= target_amount while keeping actions enabled', async () => {
    const runtime = makeRuntime({
      getActiveGoal: jest.fn(async () => ({
        data: makeGoal({
          allocated_amount: 2_000_000,
          remaining_target: 0,
          status: 'completed',
          is_completed: true,
        }),
        fromCache: false as const,
        ledgerRevision: 1,
      })),
    });

    await render(
      <AuthProvider runtime={runtime}>
        <LedgerProvider initialDate={today} initialTransactions={[]}>
          <PiggyBankScreen today={today} />
        </LedgerProvider>
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('goal-completed-badge')).toBeVisible();
    });
    expect(screen.getByText('Đã đạt mục tiêu')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Đút heo' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Sửa mục tiêu' })).toBeNull();
  });

  it('renders read-only Offline Fallback banner, disables mutations, and recovers on retry', async () => {
    let online = false;
    const getBudgetSummary = jest.fn(async () =>
      online
        ? { data: makeSummary(), fromCache: false as const, ledgerRevision: 2 }
        : {
            data: makeSummary(),
            fromCache: true as const,
            cachedAt: Date.now() - 10_000,
            ledgerRevision: 1,
            error: new ApiError({
              code: 'NETWORK_UNAVAILABLE',
              message: 'Offline',
              retryable: true,
              userMessage: 'Không thể kết nối máy chủ.',
            }),
          }
    );
    const getActiveGoal = jest.fn(async () => ({
      data: makeGoal(),
      fromCache: false as const,
      ledgerRevision: online ? 2 : 1,
    }));
    const runtime = makeRuntime({ getBudgetSummary, getActiveGoal });

    await render(
      <AuthProvider runtime={runtime}>
        <LedgerProvider initialDate={today} initialTransactions={[]}>
          <PiggyBankScreen today={today} />
        </LedgerProvider>
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('offline-fallback-banner')).toBeVisible();
    });
    expect(screen.getByText('Không thể kết nối máy chủ.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Đút heo' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Sửa mục tiêu' })).toBeNull();

    online = true;
    await act(async () => {
      await fireEvent.press(screen.getByRole('button', { name: 'Thử lại' }));
    });

    await waitFor(() => {
      expect(screen.queryByTestId('offline-fallback-banner')).toBeNull();
      expect(screen.getByRole('button', { name: 'Đút heo' })).toBeEnabled();
      expect(screen.queryByRole('button', { name: 'Sửa mục tiêu' })).toBeNull();
    });
  });

  it('shows unavailable values instead of sample money when the first fetch fails with no cache', async () => {
    const offlineError = () =>
      new ApiError({
        code: 'NETWORK_UNAVAILABLE',
        message: 'Offline',
        retryable: true,
        userMessage: 'Không thể kết nối máy chủ.',
      });
    const runtime = makeRuntime({
      getBudgetSummary: jest.fn(async () => {
        throw offlineError();
      }),
      getActiveGoal: jest.fn(async () => {
        throw offlineError();
      }),
      listTransactions: jest.fn(async () => {
        throw offlineError();
      }),
    });

    await render(
      <AuthProvider runtime={runtime}>
        <LedgerProvider initialDate={today} initialTransactions={[]}>
          <PiggyBankScreen today={today} />
        </LedgerProvider>
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('offline-fallback-banner')).toBeVisible();
    });
    expect(screen.queryByText('4.500.000 ₫')).toBeNull();
    expect(screen.queryByText('280.000 ₫')).toBeNull();
    expect(screen.getByLabelText('Tiền còn lại (Safe-to-Spend): chưa có dữ liệu')).toBeVisible();
    expect(screen.getByLabelText('Tiền đã chi hôm nay: chưa có dữ liệu')).toBeVisible();
    expect(screen.getByLabelText('Hạn mức trong ngày: chưa có dữ liệu')).toBeVisible();
    expect(screen.getByTestId('piggy-protected-total')).toHaveTextContent('—');
    expect(screen.queryByTestId('piggy-bills')).toBeNull();
    expect(screen.getByRole('button', { name: 'Mở thiết lập tài chính' })).toBeDisabled();
  });

  it('shows the protected bills also without a savings goal', async () => {
    const rent = newFixedItem('f1', { title: 'Tiền trọ', kind: 'expense', amountVnd: 1_500_000, monthDay: 28 }, '2026-07-01');
    await render(
      <LedgerProvider initialDate="2026-07-12" initialTransactions={[]} plans={[rent]} hasFixedItems>
        <PiggyBankScreen today="2026-07-12" />
      </LedgerProvider>
    );
    expect(screen.getByTestId('empty-goal-card')).toBeVisible();
    expect(screen.getByTestId('piggy-protected-total')).toHaveTextContent('1.500.000 ₫');
    expect(screen.getByTestId('piggy-bills')).toHaveTextContent('Khoản cố định chưa trả 1.500.000 ₫');
  });

  it('does not let an in-flight refresh overwrite a ledger mutation that happened meanwhile', async () => {
    let summaryCalls = 0;
    let releaseStale: (() => void) | null = null;
    const getBudgetSummary = jest.fn(async () => {
      summaryCalls += 1;
      if (summaryCalls === 2) {
        // Refresh request started before the expense: resolves late with pre-expense cash.
        await new Promise<void>((resolve) => {
          releaseStale = resolve;
        });
        return { data: makeSummary(), fromCache: false as const, ledgerRevision: 1 };
      }
      if (summaryCalls > 2) {
        return {
          data: makeSummary({ cash: 2_950_000, spent_today: 150_000 }),
          fromCache: false as const,
          ledgerRevision: 2,
        };
      }
      return { data: makeSummary(), fromCache: false as const, ledgerRevision: 1 };
    });
    const getActiveGoal = jest.fn(async () => ({
      data: makeGoal(),
      fromCache: false as const,
      ledgerRevision: summaryCalls > 2 ? 2 : 1,
    }));
    const runtime = makeRuntime({ getBudgetSummary, getActiveGoal });

    await render(
      <AuthProvider runtime={runtime}>
        <LedgerProvider initialDate={today} initialTransactions={[]}>
          <CrossTabActions />
          <RefreshAction />
          <PiggyBankScreen today={today} />
        </LedgerProvider>
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Tiền còn lại (Safe-to-Spend): 1.300.000 ₫')).toBeVisible();
    });

    await fireEvent.press(screen.getByTestId('mock-refresh'));
    await waitFor(() => expect(releaseStale).not.toBeNull());
    await fireEvent.press(screen.getByTestId('mock-log-expense'));
    expect(screen.getByLabelText('Tiền còn lại (Safe-to-Spend): 1.250.000 ₫')).toBeVisible();

    await act(async () => {
      releaseStale?.();
    });

    await waitFor(() => {
      expect(summaryCalls).toBeGreaterThan(2);
    });
    expect(screen.getByLabelText('Tiền còn lại (Safe-to-Spend): 1.250.000 ₫')).toBeVisible();
  });

  it('rejects a refresh whose summary and goal come from different ledger revisions', async () => {
    let refreshPhase: 'initial' | 'mismatch' | 'consistent' = 'initial';
    const getBudgetSummary = jest.fn(async () => {
      if (refreshPhase === 'mismatch') {
        return { data: makeSummary({ cash: 3_500_000 }), fromCache: false as const, ledgerRevision: 3 };
      }
      if (refreshPhase === 'consistent') {
        return { data: makeSummary({ cash: 3_400_000 }), fromCache: false as const, ledgerRevision: 4 };
      }
      return { data: makeSummary(), fromCache: false as const, ledgerRevision: 1 };
    });
    const getActiveGoal = jest.fn(async () => {
      if (refreshPhase === 'mismatch') {
        refreshPhase = 'consistent';
        return { data: makeGoal(), fromCache: false as const, ledgerRevision: 2 };
      }
      if (refreshPhase === 'consistent') {
        return { data: makeGoal(), fromCache: false as const, ledgerRevision: 4 };
      }
      return { data: makeGoal(), fromCache: false as const, ledgerRevision: 1 };
    });
    const runtime = makeRuntime({ getBudgetSummary, getActiveGoal });

    await render(
      <AuthProvider runtime={runtime}>
        <LedgerProvider initialDate={today} initialTransactions={[]}>
          <RefreshAction />
          <PiggyBankScreen today={today} />
        </LedgerProvider>
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Tiền còn lại (Safe-to-Spend): 1.300.000 ₫')).toBeVisible();
    });

    refreshPhase = 'mismatch';
    await act(async () => {
      await fireEvent.press(screen.getByTestId('mock-refresh'));
    });

    // 3.400.000 cash − 1.700.000 protected; the rev-3/rev-2 pair (3.500.000 cash) must never be applied.
    await waitFor(() => {
      expect(screen.getByLabelText('Tiền còn lại (Safe-to-Spend): 1.700.000 ₫')).toBeVisible();
    });
    expect(screen.queryByLabelText('Tiền còn lại (Safe-to-Spend): 1.800.000 ₫')).toBeNull();
  });

  it('enters consistent read-only mode when post-write refresh fails and recovers on retry', async () => {
    let summaryMode: 'initial' | 'fail' | 'recovered' = 'initial';
    let currentGoal = makeGoal();
    const results: Record<string, boolean> = {};
    const updateActiveGoal = jest.fn(async () => currentGoal);
    const allocateToActiveGoal = jest.fn(async ({ amount }) => {
      currentGoal = makeGoal({
        allocated_amount: currentGoal.allocated_amount + amount,
        remaining_target: Math.max(0, currentGoal.target_amount - (currentGoal.allocated_amount + amount)),
      });
      summaryMode = 'fail';
      return currentGoal;
    });
    const getBudgetSummary = jest.fn(async () => {
      if (summaryMode === 'fail') {
        throw new ApiError({
          code: 'NETWORK_UNAVAILABLE',
          message: 'Offline',
          retryable: true,
          userMessage: 'Không thể đồng bộ ngân sách sau khi đút heo.',
        });
      }
      if (summaryMode === 'recovered') {
        return {
          data: makeSummary({
            savings_allocated: 1_200_000,
            savings_reserved: 0,
            protected: 1_700_000,
            safe_to_spend: 1_300_000,
          }),
          fromCache: false as const,
          ledgerRevision: 2,
        };
      }
      return { data: makeSummary(), fromCache: false as const, ledgerRevision: 1 };
    });
    const getActiveGoal = jest.fn(async () => ({
      data: currentGoal,
      fromCache: false as const,
      ledgerRevision: summaryMode === 'recovered' ? 2 : 1,
    }));
    const runtime = makeRuntime({
      getBudgetSummary,
      getActiveGoal,
      updateActiveGoal,
      allocateToActiveGoal,
    });

    await render(
      <AuthProvider runtime={runtime}>
        <LedgerProvider initialDate={today} initialTransactions={[]}>
          <DirectMutationGuards
            onResult={(label, ok) => {
              results[label] = ok;
            }}
          />
          <PiggyBankScreen today={today} />
        </LedgerProvider>
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Đút heo' })).toBeEnabled();
    });

    await fireEvent.press(screen.getByRole('button', { name: 'Đút heo' }));
    await fireEvent.changeText(screen.getByLabelText('Số tiền đút heo'), '200000');
    await fireEvent.press(screen.getByRole('button', { name: 'Xác nhận đút heo' }));

    await waitFor(() => {
      expect(screen.getByTestId('offline-fallback-banner')).toBeVisible();
    });
    expect(screen.getByText('Đang ở chế độ chỉ đọc')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Đút heo' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Sửa mục tiêu' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Đặt/Thay đổi mục tiêu' })).toBeNull();

    await act(async () => {
      await fireEvent.press(screen.getByTestId('mock-direct-save-goal'));
      await fireEvent.press(screen.getByTestId('mock-direct-allocate'));
    });
    await waitFor(() => {
      expect(results.save).toBe(false);
      expect(results.allocate).toBe(false);
    });
    expect(updateActiveGoal).not.toHaveBeenCalled();
    expect(allocateToActiveGoal).toHaveBeenCalledTimes(1);

    summaryMode = 'recovered';
    await act(async () => {
      await fireEvent.press(screen.getByRole('button', { name: 'Thử lại' }));
    });
    await waitFor(() => {
      expect(screen.queryByTestId('offline-fallback-banner')).toBeNull();
      expect(screen.getByRole('button', { name: 'Đút heo' })).toBeEnabled();
      expect(screen.queryByRole('button', { name: 'Sửa mục tiêu' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Đặt/Thay đổi mục tiêu' })).toBeNull();
    });
  });

  it('ignores an older refresh rejection after a newer refresh has succeeded', async () => {
    let summaryCall = 0;
    let rejectStale: ((err: Error) => void) | null = null;
    const getBudgetSummary = jest.fn(() => {
      summaryCall += 1;
      if (summaryCall === 1) {
        return Promise.resolve({
          data: makeSummary({ cash: 3_000_000, protected: 1_700_000, safe_to_spend: 1_300_000 }),
          fromCache: false as const,
          ledgerRevision: 1,
        });
      }
      if (summaryCall === 2) {
        return new Promise<never>((_, reject) => {
          rejectStale = reject;
        });
      }
      return Promise.resolve({
        data: makeSummary({ cash: 3_500_000, protected: 1_700_000, safe_to_spend: 1_800_000 }),
        fromCache: false as const,
        ledgerRevision: 2,
      });
    });
    const getActiveGoal = jest.fn(() =>
      Promise.resolve({
        data: makeGoal(),
        fromCache: false as const,
        ledgerRevision: summaryCall >= 3 ? 2 : 1,
      })
    );
    const runtime = makeRuntime({ getBudgetSummary, getActiveGoal });

    await render(
      <AuthProvider runtime={runtime}>
        <LedgerProvider initialDate={today} initialTransactions={[]}>
          <RefreshAction />
          <PiggyBankScreen today={today} />
        </LedgerProvider>
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Tiền còn lại (Safe-to-Spend): 1.300.000 ₫')).toBeVisible();
    });

    // Start Refresh A (will stay pending and reject after Refresh B succeeds).
    await fireEvent.press(screen.getByTestId('mock-refresh'));
    await waitFor(() => expect(rejectStale).not.toBeNull());

    // Start Refresh B (resolves first with fresh rev-2 values).
    await act(async () => {
      await fireEvent.press(screen.getByTestId('mock-refresh'));
    });
    await waitFor(() => {
      expect(screen.getByLabelText('Tiền còn lại (Safe-to-Spend): 1.800.000 ₫')).toBeVisible();
    });

    // Reject obsolete Refresh A after Refresh B has already succeeded.
    await act(async () => {
      rejectStale?.(
        new ApiError({
          code: 'NETWORK_UNAVAILABLE',
          message: 'Stale failure',
          retryable: true,
          userMessage: 'Lỗi cũ không được ghi đè.',
        })
      );
      await Promise.resolve();
    });

    expect(screen.queryByTestId('offline-fallback-banner')).toBeNull();
    expect(screen.getByRole('button', { name: 'Đút heo' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Sửa mục tiêu' })).toBeNull();
    expect(screen.getByLabelText('Tiền còn lại (Safe-to-Spend): 1.800.000 ₫')).toBeVisible();
  });

  it('ignores an obsolete post-allocation refresh rejection after a newer refresh succeeds', async () => {
    let summaryCall = 0;
    let rejectPostWriteRefresh: ((err: Error) => void) | null = null;
    let currentGoal = makeGoal();
    const allocateToActiveGoal = jest.fn(async ({ amount }) => {
      currentGoal = makeGoal({
        allocated_amount: currentGoal.allocated_amount + amount,
        remaining_target: Math.max(
          0,
          currentGoal.target_amount - (currentGoal.allocated_amount + amount)
        ),
      });
      return currentGoal;
    });
    const getBudgetSummary = jest.fn(() => {
      summaryCall += 1;
      if (summaryCall === 1) {
        return Promise.resolve({
          data: makeSummary({ cash: 3_000_000, protected: 1_700_000, safe_to_spend: 1_300_000 }),
          fromCache: false as const,
          ledgerRevision: 1,
        });
      }
      if (summaryCall === 2) {
        return new Promise<never>((_, reject) => {
          rejectPostWriteRefresh = reject;
        });
      }
      return Promise.resolve({
        data: makeSummary({
          cash: 3_600_000,
          savings_allocated: 1_200_000,
          savings_reserved: 0,
          protected: 1_700_000,
          safe_to_spend: 1_900_000,
        }),
        fromCache: false as const,
        ledgerRevision: 3,
      });
    });
    const getActiveGoal = jest.fn(() =>
      Promise.resolve({
        data: currentGoal,
        fromCache: false as const,
        ledgerRevision: summaryCall >= 3 ? 3 : 1,
      })
    );
    const runtime = makeRuntime({
      getBudgetSummary,
      getActiveGoal,
      allocateToActiveGoal,
    });

    await render(
      <AuthProvider runtime={runtime}>
        <LedgerProvider initialDate={today} initialTransactions={[]}>
          <RefreshAction />
          <PiggyBankScreen today={today} />
        </LedgerProvider>
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Đút heo' })).toBeEnabled();
    });

    await fireEvent.press(screen.getByRole('button', { name: 'Đút heo' }));
    await fireEvent.changeText(screen.getByLabelText('Số tiền đút heo'), '200000');
    await fireEvent.press(screen.getByRole('button', { name: 'Xác nhận đút heo' }));

    await waitFor(() => expect(rejectPostWriteRefresh).not.toBeNull());

    // Newer refresh succeeds before the post-allocation refresh rejects.
    await act(async () => {
      await fireEvent.press(screen.getByTestId('mock-refresh'));
    });
    await waitFor(() => {
      expect(screen.getByLabelText('Tiền còn lại (Safe-to-Spend): 1.900.000 ₫')).toBeVisible();
    });

    await act(async () => {
      rejectPostWriteRefresh?.(
        new ApiError({
          code: 'NETWORK_UNAVAILABLE',
          message: 'Obsolete post-write refresh error',
          retryable: true,
          userMessage: 'Lỗi đồng bộ sau đút heo không được ghi đè.',
        })
      );
      await Promise.resolve();
    });

    expect(screen.queryByTestId('offline-fallback-banner')).toBeNull();
    expect(screen.getByRole('button', { name: 'Đút heo' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Sửa mục tiêu' })).toBeNull();
    expect(screen.getByLabelText('Tiền còn lại (Safe-to-Spend): 1.900.000 ₫')).toBeVisible();
  });

  it('allocates savings to a goal configured through financial setup in local-only mode', async () => {
    function SetupAction() {
      const { applyOnboardingProfile } = useLedger();
      return (
        <Pressable testID="mock-financial-setup" onPress={() => void applyOnboardingProfile({
          monthlyAllowanceVnd: 4_500_000,
          commitments: [],
          goal: { title: 'Quỹ local', targetVnd: 1_000_000, initialSavedVnd: 0, deadline: '2026-08-11' },
          completedAt: '2026-07-12T00:00:00.000Z',
        }, today)}>
          <Text>Configure</Text>
        </Pressable>
      );
    }

    await render(
      <LedgerProvider initialDate={today} initialTransactions={[]}>
        <SetupAction />
        <PiggyBankScreen today={today} />
      </LedgerProvider>
    );

    await fireEvent.press(screen.getByTestId('mock-financial-setup'));
    await waitFor(() => expect(screen.getByText('Quỹ local')).toBeVisible());
    expect(screen.getByTestId('piggy-protected-total')).toHaveTextContent('0 ₫');

    await fireEvent.press(screen.getByRole('button', { name: 'Đút heo' }));
    await fireEvent.changeText(screen.getByLabelText('Số tiền đút heo'), '200000');
    await fireEvent.press(screen.getByRole('button', { name: 'Xác nhận đút heo' }));

    await waitFor(() => {
      expect(screen.getByText(/Tiết kiệm 200\.000 ₫ trên mục tiêu/)).toBeVisible();
      expect(screen.getByRole('progressbar')).toHaveAccessibilityValue({ now: 20 });
      expect(screen.getByTestId('piggy-protected-total')).toHaveTextContent('200.000 ₫');
    });
  });

  it('animates liquid wave only for intermediate progress when focused and reduced-motion is off', async () => {
    const reducedMotionSpy = jest.spyOn(Reanimated, 'useReducedMotion').mockReturnValue(false);
    const withRepeatSpy = jest.spyOn(Reanimated, 'withRepeat');

    try {
      const { rerender } = await render(<PiggyIllustration progress={0} animate />);
      expect(withRepeatSpy).not.toHaveBeenCalled();

      await rerender(<PiggyIllustration progress={100} animate />);
      expect(withRepeatSpy).not.toHaveBeenCalled();

      await rerender(<PiggyIllustration progress={50} animate={false} />);
      expect(withRepeatSpy).not.toHaveBeenCalled();

      await rerender(<PiggyIllustration progress={50} animate />);
      expect(withRepeatSpy).toHaveBeenCalledTimes(1);

      withRepeatSpy.mockClear();
      reducedMotionSpy.mockReturnValue(true);
      await rerender(<PiggyIllustration progress={60} animate />);
      expect(withRepeatSpy).not.toHaveBeenCalled();
    } finally {
      withRepeatSpy.mockRestore();
      reducedMotionSpy.mockRestore();
    }
  });

  it('updates dailyBudgetLimit symmetrically when adding and deleting a local income transaction', async () => {
    function IncomeLifecycleHarness() {
      const {
        applyOnboardingProfile,
        addTransaction,
        deleteTransaction,
        historyTransactions,
        availableBalance,
        dailyBudgetLimit,
      } = useLedger();
      return (
        <>
          <Text testID="local-balance">{String(availableBalance)}</Text>
          <Text testID="local-daily-limit">{String(dailyBudgetLimit)}</Text>
          <Pressable
            testID="setup-local-budget"
            onPress={() =>
              void applyOnboardingProfile(
                {
                  monthlyAllowanceVnd: 4_500_000,
                  commitments: [],
                  goal: {
                    title: 'Quỹ dự phòng',
                    targetVnd: 1_000_000,
                    initialSavedVnd: 0,
                    deadline: '2026-08-11',
                  },
                  completedAt: '2026-07-12T00:00:00.000Z',
                },
                today
              )
            }
          >
            <Text>Setup</Text>
          </Pressable>
          <Pressable
            testID="add-local-income"
            onPress={() =>
              addTransaction({
                amount: 300_000,
                kind: 'income',
                categoryId: 'other',
                note: 'Làm thêm',
                date: today,
                time: '10:00',
              })
            }
          >
            <Text>Add Income</Text>
          </Pressable>
          <Pressable
            testID="delete-local-income"
            onPress={() => {
              const inc = historyTransactions.find((tx) => tx.kind === 'income');
              if (inc) void deleteTransaction(inc.id);
            }}
          >
            <Text>Delete Income</Text>
          </Pressable>
        </>
      );
    }

    await render(
      <LedgerProvider initialDate={today} initialTransactions={[]}>
        <IncomeLifecycleHarness />
      </LedgerProvider>
    );

    await fireEvent.press(screen.getByTestId('setup-local-budget'));
    const baselineLimit = Number(screen.getByTestId('local-daily-limit').props.children);
    await fireEvent.press(screen.getByTestId('add-local-income'));
    expect(screen.getByTestId('local-balance')).toHaveTextContent('4800000');
    const boostedLimit = Number(screen.getByTestId('local-daily-limit').props.children);
    expect(boostedLimit).toBeGreaterThan(baselineLimit);

    await fireEvent.press(screen.getByTestId('delete-local-income'));
    await waitFor(() => {
      expect(screen.getByTestId('local-balance')).toHaveTextContent('4500000');
      expect(screen.getByTestId('local-daily-limit')).toHaveTextContent(String(baselineLimit));
    });
  });
});
