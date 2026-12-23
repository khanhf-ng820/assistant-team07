import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import type { BudgetSummaryResponse, GoalResponse } from '../src/api/contracts';
import { AuthProvider } from '../src/auth/AuthContext';
import { FinancialOnboardingScreen } from '../src/components/onboarding/FinancialOnboardingScreen';
import { LedgerProvider, useLedger } from '../src/context/LedgerContext';
import { OnboardingProfile } from '../src/onboarding/financialOnboarding';
import type { CarentaApiClient, CarentaRuntime } from '../src/runtime/carentaRuntime';

function OnboardingHarness({
  today,
  onComplete,
}: {
  today: string;
  onComplete: (profile: OnboardingProfile) => void;
}) {
  const { addConfirmedExpense, availableBalance, dailyBudgetLimit, onboardingProfile } = useLedger();

  return (
    <View>
      <Text testID="ledger-balance">{String(availableBalance)}</Text>
      <Text testID="ledger-daily-limit">{String(dailyBudgetLimit)}</Text>
      <Text testID="ledger-goal-title">{onboardingProfile?.goal.title ?? 'none'}</Text>
      <Pressable
        testID="record-confirmed-expense"
        onPress={() => addConfirmedExpense({
          id: 'confirmed-expense',
          amount: 25_000,
          kind: 'expense',
          category: 'food',
          date: today,
          idempotency_key: 'confirmed-expense',
          created_at: `${today}T08:00:00Z`,
        })}
      >
        <Text>Ghi nhận khoản chi thử</Text>
      </Pressable>
      <FinancialOnboardingScreen today={today} onComplete={onComplete} />
    </View>
  );
}

describe('FinancialOnboardingScreen Flow (Slice 4 #54)', () => {
  it('completes 3-step onboarding, preserves deadline on cancel, applies picked date, and syncs LedgerContext', async () => {
    const onComplete = jest.fn();

    await render(
      <LedgerProvider>
        <OnboardingHarness today="2026-07-12" onComplete={onComplete} />
      </LedgerProvider>
    );

    // Step 1: Allowance + boundary guard + zero food/pantry/recipe copy
    expect(screen.getByTestId('onboarding-step-allowance')).toBeVisible();
    expect(screen.queryByText(/pantry|recipe|dietary|thực đơn|tủ lạnh|ăn kiêng/i)).toBeNull();

    await fireEvent.changeText(screen.getByTestId('onboarding-allowance-input'), '0');
    await fireEvent.press(screen.getByTestId('onboarding-next-step-button'));
    expect(screen.getByTestId('onboarding-allowance-error')).toBeVisible();

    await fireEvent.changeText(screen.getByTestId('onboarding-allowance-input'), '4.500.000');
    await fireEvent.press(screen.getByTestId('onboarding-next-step-button'));

    // Step 2: Commitments + validation + add & remove
    expect(screen.getByTestId('onboarding-step-commitments')).toBeVisible();
    expect(screen.queryByText(/pantry|recipe|dietary|thực đơn|tủ lạnh|ăn kiêng/i)).toBeNull();

    await fireEvent.press(screen.getByTestId('onboarding-add-commitment-button'));
    expect(screen.getByTestId('onboarding-commitment-error')).toBeVisible();

    await fireEvent.press(screen.getByTestId('commitment-preset-Tiền trọ'));
    expect(screen.getByTestId('onboarding-commitments-total')).toHaveTextContent('1.500.000 ₫');

    await fireEvent.changeText(screen.getByTestId('onboarding-commitment-title-input'), 'Internet');
    await fireEvent.changeText(screen.getByTestId('onboarding-commitment-amount-input'), '200000');
    await fireEvent.press(screen.getByTestId('onboarding-add-commitment-button'));
    expect(screen.getByTestId('onboarding-commitments-total')).toHaveTextContent('1.700.000 ₫');

    // Remove the newly added Internet item
    const removeButtons = screen.getAllByRole('button', { name: /^Xóa / });
    await fireEvent.press(removeButtons[1]);
    expect(screen.getByTestId('onboarding-commitments-total')).toHaveTextContent('1.500.000 ₫');

    await fireEvent.press(screen.getByTestId('onboarding-next-step-button'));

    // Step 3: Goal setup ("Đặt Goal") + GoalDeadlinePickerModal cancel vs confirm
    expect(screen.getByTestId('onboarding-step-goal')).toBeVisible();
    expect(screen.queryByText(/pantry|recipe|dietary|thực đơn|tủ lạnh|ăn kiêng/i)).toBeNull();

    await fireEvent.changeText(screen.getByTestId('onboarding-goal-title-input'), 'Laptop học tập');
    await fireEvent.changeText(screen.getByTestId('onboarding-goal-target-input'), '2000000');
    await fireEvent.changeText(screen.getByTestId('onboarding-goal-saved-input'), '1250000');

    // Default deadline from 2026-07-12 + 3 months = 2026-10-12
    expect(screen.getByTestId('onboarding-goal-deadline-text')).toHaveTextContent(/2026-10-12/);

    // Open calendar picker, move back to August 2026, select 2026-08-11, then Cancel -> restores 2026-10-12
    await fireEvent.press(screen.getByTestId('onboarding-open-deadline-picker'));
    expect(screen.getByTestId('goal-deadline-picker-modal')).toBeVisible();
    await fireEvent.press(screen.getByTestId('deadline-picker-prev-month'));
    await fireEvent.press(screen.getByTestId('deadline-picker-prev-month'));
    await fireEvent.press(screen.getByTestId('deadline-day-2026-08-11'));
    await fireEvent.press(screen.getByTestId('deadline-picker-cancel'));
    expect(screen.getByTestId('onboarding-goal-deadline-text')).toHaveTextContent(/2026-10-12/);

    // Open again, pick 2026-08-11, and Confirm -> 30 saving days -> 750.000 ₫ / tháng
    await fireEvent.press(screen.getByTestId('onboarding-open-deadline-picker'));
    await fireEvent.press(screen.getByTestId('deadline-picker-prev-month'));
    await fireEvent.press(screen.getByTestId('deadline-picker-prev-month'));
    await fireEvent.press(screen.getByTestId('deadline-day-2026-08-11'));
    await fireEvent.press(screen.getByTestId('deadline-picker-confirm'));

    expect(screen.getByTestId('onboarding-goal-deadline-text')).toHaveTextContent(/2026-08-11/);
    expect(screen.getByTestId('onboarding-monthly-deduction')).toHaveTextContent(
      '750.000 ₫ / tháng (30 ngày)'
    );
    expect(screen.getByTestId('onboarding-daily-deduction')).toHaveTextContent(
      /25\.000 ₫ \/ ngày/
    );

    await fireEvent.press(screen.getByTestId('onboarding-finish-button'));

    expect(onComplete).toHaveBeenCalledTimes(1);
    const savedProfile = onComplete.mock.calls[0][0] as OnboardingProfile;
    expect(savedProfile.monthlyAllowanceVnd).toBe(4_500_000);
    expect(savedProfile.commitments).toHaveLength(1);
    expect(savedProfile.goal).toEqual({
      title: 'Laptop học tập',
      targetVnd: 2_000_000,
      deadline: '2026-08-11',
      initialSavedVnd: 1_250_000,
    });
    expect(screen.getByTestId('ledger-balance')).toHaveTextContent('4500000');
    expect(screen.getByTestId('ledger-goal-title')).toHaveTextContent('Laptop học tập');
    await fireEvent.press(screen.getByTestId('record-confirmed-expense'));
    await fireEvent.press(screen.getByTestId('record-confirmed-expense'));
    expect(screen.getByTestId('ledger-balance')).toHaveTextContent('4475000');
  });

  it('surfaces explicit shortfall banner and preserves 0 VND daily allowance when finished', async () => {
    const onComplete = jest.fn();

    await render(
      <LedgerProvider>
        <OnboardingHarness today="2026-07-12" onComplete={onComplete} />
      </LedgerProvider>
    );

    await fireEvent.press(screen.getByTestId('allowance-preset-2000000'));
    await fireEvent.press(screen.getByTestId('onboarding-next-step-button'));

    await fireEvent.press(screen.getByTestId('commitment-preset-Tiền trọ'));
    await fireEvent.press(screen.getByTestId('commitment-preset-Học phí / Tài liệu'));
    await fireEvent.press(screen.getByTestId('commitment-preset-Điện nước & Internet'));
    await fireEvent.press(screen.getByTestId('onboarding-next-step-button'));

    await fireEvent.press(screen.getByTestId('deadline-preset-1m'));
    expect(screen.getByTestId('onboarding-shortfall-banner')).toBeVisible();
    expect(screen.getByTestId('onboarding-daily-allowance')).toHaveTextContent('0 ₫');

    await fireEvent.press(screen.getByTestId('onboarding-finish-button'));

    await waitFor(() => {
      expect(onComplete).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByTestId('ledger-daily-limit')).toHaveTextContent('0');
    expect(screen.getByTestId('ledger-balance')).toHaveTextContent('2000000');
  });

  it('persists onboarding budget & goal through FastAPI and hydrates balance, commitments, goal, and 0 VND allowance across provider remount', async () => {
    const serverState: {
      summary: BudgetSummaryResponse;
      goal: GoalResponse | null;
    } = {
      summary: {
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
        engine: 'deterministic-v1',
      },
      goal: null,
    };

    const configureBudget = jest.fn(async (payload) => {
      const cash = payload.opening_balance ?? 0;
      const commitments = payload.unpaid_commitments ?? 0;
      const reserved = payload.savings_reserved ?? 0;
      const protectedTotal = commitments + reserved;
      const safeToSpend = Math.max(0, cash - protectedTotal);
      serverState.summary = {
        ...serverState.summary,
        cash,
        unpaid_commitments: commitments,
        savings_reserved: reserved,
        protected: protectedTotal,
        safe_to_spend: safeToSpend,
        funding_shortfall: Math.max(0, protectedTotal - cash),
        daily_budget: Math.floor(safeToSpend / 20),
      };
      return { status: 'ok', message: 'updated' };
    });

    const createGoal = jest.fn(async (payload) => {
      serverState.goal = {
        id: 'goal-1',
        title: payload.title,
        target_amount: payload.target_amount,
        deadline: payload.deadline,
        allocated_amount: 0,
        remaining_target: payload.target_amount,
        saving_days: 31,
        suggested_daily_saving: Math.ceil(payload.target_amount / 31),
        status: 'on_track',
        is_completed: false,
        created_at: '2026-07-12T00:00:00Z',
      };
      return serverState.goal;
    });

    const getBudgetSummary = jest.fn(async () => ({
      data: serverState.summary,
      fromCache: false as const,
    }));

    const getActiveGoal = jest.fn(async () => {
      if (!serverState.goal) {
        throw new Error('NOT_FOUND');
      }
      return { data: serverState.goal, fromCache: false as const };
    });

    const mockApiClient = {
      configureBudget,
      createGoal,
      updateActiveGoal: jest.fn(),
      allocateToActiveGoal: jest.fn(),
      getBudgetSummary,
      getActiveGoal,
    } as unknown as CarentaApiClient;

    const stableSnapshot = {
      status: 'authenticated' as const,
      student: { id: 'stu-1', email: 'minh@student.edu.vn', role: 'authenticated' },
      error: null,
      isApiConfigured: true,
      canRetryRestore: false,
    };

    const mockRuntime: CarentaRuntime = {
      getSnapshot: () => stableSnapshot,
      subscribe: () => () => {},
      restore: async () => {},
      signIn: async () => {},
      signOut: async () => {},
      apiClient: mockApiClient,
    };

    const onComplete = jest.fn();
    const firstRender = await render(
      <AuthProvider runtime={mockRuntime}>
        <LedgerProvider>
          <OnboardingHarness today="2026-07-12" onComplete={onComplete} />
        </LedgerProvider>
      </AuthProvider>
    );

    // Shortfall case: 2,000,000 VND allowance, 1,500,000 + 500,000 commitments, 1-month goal
    await fireEvent.press(screen.getByTestId('allowance-preset-2000000'));
    await fireEvent.press(screen.getByTestId('onboarding-next-step-button'));
    await fireEvent.press(screen.getByTestId('commitment-preset-Tiền trọ'));
    await fireEvent.press(screen.getByTestId('commitment-preset-Học phí / Tài liệu'));
    await fireEvent.press(screen.getByTestId('onboarding-next-step-button'));
    await fireEvent.press(screen.getByTestId('deadline-preset-1m'));

    await fireEvent.press(screen.getByTestId('onboarding-finish-button'));

    await waitFor(() => {
      expect(onComplete).toHaveBeenCalledTimes(1);
    });
    expect(configureBudget).toHaveBeenCalledWith(
      expect.objectContaining({
        opening_balance: 2_000_000,
        unpaid_commitments: 2_000_000,
      })
    );
    expect(createGoal).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Quỹ dự phòng sinh viên',
        target_amount: 2_000_000,
      }),
      '2026-07-12'
    );
    expect(screen.getByTestId('ledger-balance')).toHaveTextContent('2000000');
    expect(screen.getByTestId('ledger-daily-limit')).toHaveTextContent('0');

    // Simulate reload/remount of LedgerProvider: persisted server state must survive
    await firstRender.unmount();

    await render(
      <AuthProvider runtime={mockRuntime}>
        <LedgerProvider>
          <OnboardingHarness today="2026-07-12" onComplete={onComplete} />
        </LedgerProvider>
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('ledger-balance')).toHaveTextContent('2000000');
      expect(screen.getByTestId('ledger-daily-limit')).toHaveTextContent('0');
      expect(screen.getByTestId('ledger-goal-title')).toHaveTextContent('Quỹ dự phòng sinh viên');
    });
  });

  it('retains onboarding screen and surfaces error when FastAPI persistence fails, then succeeds on retry', async () => {
    const configureBudget = jest
      .fn()
      .mockRejectedValueOnce(new Error('Máy chủ tạm thời không phản hồi'))
      .mockResolvedValueOnce({ status: 'ok', message: 'updated' });

    const createGoal = jest.fn().mockResolvedValue({
      id: 'goal-2',
      title: 'Quỹ dự phòng sinh viên',
      target_amount: 2_000_000,
      deadline: '2026-10-12',
      allocated_amount: 0,
      remaining_target: 2_000_000,
      saving_days: 92,
      suggested_daily_saving: 22_000,
      status: 'on_track',
      is_completed: false,
      created_at: '2026-07-12T00:00:00Z',
    });

    const getBudgetSummary = jest.fn().mockResolvedValue({
      data: {
        cash: 3_000_000,
        total_income: 0,
        total_expense: 0,
        unpaid_commitments: 0,
        savings_allocated: 0,
        savings_reserved: 440_000,
        protected: 440_000,
        safe_to_spend: 2_560_000,
        funding_shortfall: 0,
        days_remaining: 20,
        daily_budget: 128_000,
        spent_today: 0,
        remaining_today: 128_000,
        is_overspent_today: false,
        overspent_amount_today: 0,
        subsequent_daily_budget: 128_000,
        is_period_exhausted: false,
        engine: 'deterministic-v1',
      },
      fromCache: false as const,
    });

    const mockApiClient = {
      configureBudget,
      createGoal,
      updateActiveGoal: jest.fn(),
      allocateToActiveGoal: jest.fn(),
      getBudgetSummary,
      getActiveGoal: jest.fn().mockRejectedValue(new Error('NOT_FOUND')),
    } as unknown as CarentaApiClient;

    const stableSnapshot = {
      status: 'authenticated' as const,
      student: { id: 'stu-2', email: 'lan@student.edu.vn', role: 'authenticated' },
      error: null,
      isApiConfigured: true,
      canRetryRestore: false,
    };

    const mockRuntime: CarentaRuntime = {
      getSnapshot: () => stableSnapshot,
      subscribe: () => () => {},
      restore: async () => {},
      signIn: async () => {},
      signOut: async () => {},
      apiClient: mockApiClient,
    };

    const onComplete = jest.fn();
    await render(
      <AuthProvider runtime={mockRuntime}>
        <LedgerProvider>
          <OnboardingHarness today="2026-07-12" onComplete={onComplete} />
        </LedgerProvider>
      </AuthProvider>
    );

    await fireEvent.press(screen.getByTestId('allowance-preset-3000000'));
    await fireEvent.press(screen.getByTestId('onboarding-next-step-button'));
    await fireEvent.press(screen.getByTestId('onboarding-next-step-button'));

    await fireEvent.press(screen.getByTestId('onboarding-finish-button'));

    await waitFor(() => {
      expect(screen.getByTestId('onboarding-goal-error')).toHaveTextContent(
        'Máy chủ tạm thời không phản hồi'
      );
    });
    expect(onComplete).not.toHaveBeenCalled();

    // Retry succeeds
    await fireEvent.press(screen.getByTestId('onboarding-finish-button'));

    await waitFor(() => {
      expect(onComplete).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByTestId('ledger-balance')).toHaveTextContent('3000000');
    expect(screen.getByTestId('ledger-daily-limit')).toHaveTextContent('128000');
  });

  it('blocks API onboarding writes when session is signed_out or restoring', async () => {
    const configureBudget = jest.fn();
    const createGoal = jest.fn();
    const mockApiClient = {
      configureBudget,
      createGoal,
      updateActiveGoal: jest.fn(),
      allocateToActiveGoal: jest.fn(),
      getBudgetSummary: jest.fn(),
      getActiveGoal: jest.fn(),
    } as unknown as CarentaApiClient;

    const signedOutSnapshot = {
      status: 'signed_out' as const,
      student: null,
      error: null,
      isApiConfigured: true,
      canRetryRestore: false,
    };

    const mockRuntime: CarentaRuntime = {
      getSnapshot: () => signedOutSnapshot,
      subscribe: () => () => {},
      restore: async () => {},
      signIn: async () => {},
      signOut: async () => {},
      apiClient: mockApiClient,
    };

    const onComplete = jest.fn();
    await render(
      <AuthProvider runtime={mockRuntime}>
        <LedgerProvider>
          <OnboardingHarness today="2026-07-12" onComplete={onComplete} />
        </LedgerProvider>
      </AuthProvider>
    );

    await fireEvent.press(screen.getByTestId('allowance-preset-3000000'));
    await fireEvent.press(screen.getByTestId('onboarding-next-step-button'));
    await fireEvent.press(screen.getByTestId('onboarding-next-step-button'));
    await fireEvent.press(screen.getByTestId('onboarding-finish-button'));

    await waitFor(() => {
      expect(screen.getByTestId('onboarding-goal-error')).toHaveTextContent(
        /Phiên đăng nhập chưa sẵn sàng/
      );
    });
    expect(configureBudget).not.toHaveBeenCalled();
    expect(createGoal).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('re-hydrates server budget summary when configureBudget succeeds but createGoal fails', async () => {
    const configureBudget = jest.fn().mockResolvedValue({ status: 'ok', message: 'updated' });
    const createGoal = jest
      .fn()
      .mockRejectedValueOnce(new Error('Lỗi tạo mục tiêu'))
      .mockResolvedValueOnce({
        id: 'goal-partial-1',
        title: 'Quỹ dự phòng sinh viên',
        target_amount: 2_000_000,
        deadline: '2026-10-12',
        allocated_amount: 0,
        remaining_target: 2_000_000,
        saving_days: 92,
        suggested_daily_saving: 22_000,
        status: 'on_track',
        is_completed: false,
        created_at: '2026-07-12T00:00:00Z',
      });

    const serverSummary: BudgetSummaryResponse = {
      cash: 3_000_000,
      total_income: 0,
      total_expense: 0,
      unpaid_commitments: 0,
      savings_allocated: 0,
      savings_reserved: 440_000,
      protected: 440_000,
      safe_to_spend: 2_560_000,
      funding_shortfall: 0,
      days_remaining: 20,
      daily_budget: 128_000,
      spent_today: 0,
      remaining_today: 128_000,
      is_overspent_today: false,
      overspent_amount_today: 0,
      subsequent_daily_budget: 128_000,
      is_period_exhausted: false,
      engine: 'deterministic-v1',
    };

    const getBudgetSummary = jest
      .fn()
      .mockResolvedValueOnce({
        data: { ...serverSummary, cash: 0, savings_reserved: 0, protected: 0, safe_to_spend: 0, daily_budget: 0 },
        fromCache: false as const,
      })
      .mockResolvedValue({
        data: serverSummary,
        fromCache: false as const,
      });

    const mockApiClient = {
      configureBudget,
      createGoal,
      updateActiveGoal: jest.fn(),
      allocateToActiveGoal: jest.fn(),
      getBudgetSummary,
      getActiveGoal: jest.fn().mockRejectedValue(new Error('NOT_FOUND')),
    } as unknown as CarentaApiClient;

    const stableSnapshot = {
      status: 'authenticated' as const,
      student: { id: 'stu-3', email: 'an@student.edu.vn', role: 'authenticated' },
      error: null,
      isApiConfigured: true,
      canRetryRestore: false,
    };

    const mockRuntime: CarentaRuntime = {
      getSnapshot: () => stableSnapshot,
      subscribe: () => () => {},
      restore: async () => {},
      signIn: async () => {},
      signOut: async () => {},
      apiClient: mockApiClient,
    };

    const onComplete = jest.fn();
    await render(
      <AuthProvider runtime={mockRuntime}>
        <LedgerProvider>
          <OnboardingHarness today="2026-07-12" onComplete={onComplete} />
        </LedgerProvider>
      </AuthProvider>
    );

    await fireEvent.press(screen.getByTestId('allowance-preset-3000000'));
    await fireEvent.press(screen.getByTestId('onboarding-next-step-button'));
    await fireEvent.press(screen.getByTestId('onboarding-next-step-button'));
    await fireEvent.press(screen.getByTestId('onboarding-finish-button'));

    await waitFor(() => {
      expect(screen.getByTestId('onboarding-goal-error')).toHaveTextContent(
        'Đã lưu ngân sách nhưng chưa lưu được mục tiêu: Lỗi tạo mục tiêu'
      );
    });
    expect(onComplete).not.toHaveBeenCalled();
    // Reconciled local balance & daily limit match server state despite step 2 failure
    expect(screen.getByTestId('ledger-balance')).toHaveTextContent('3000000');
    expect(screen.getByTestId('ledger-daily-limit')).toHaveTextContent('128000');

    // Retry completes cleanly
    await fireEvent.press(screen.getByTestId('onboarding-finish-button'));
    await waitFor(() => {
      expect(onComplete).toHaveBeenCalledTimes(1);
    });
  });
});
