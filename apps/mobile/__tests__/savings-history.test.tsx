import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';
import type { BudgetSummaryResponse, GoalAllocationRequest, GoalResponse, SavingsMovementResponse } from '../src/api/contracts';
import { ApiError } from '../src/api/errors';
import { AuthProvider } from '../src/auth/AuthContext';
import { PiggyBankScreen } from '../src/components/PiggyBankScreen';
import { LedgerProvider, useLedger } from '../src/context/LedgerContext';
import type { AuthSnapshot, CarentaApiClient, CarentaRuntime } from '../src/runtime/carentaRuntime';

const TODAY = '2026-12-22';
const goal: GoalResponse = {
  id: 'g1', title: 'Mua laptop', target_amount: 2_000_000, deadline: '2027-01-21', allocated_amount: 500_000, remaining_target: 1_500_000,
  saving_days: 30, suggested_daily_saving: 50_000, status: 'on_track', is_completed: false, created_at: `${TODAY}T00:00:00.000Z`,
};
const summary: BudgetSummaryResponse = {
  cash: 3_000_000, total_income: 3_000_000, total_expense: 0, unpaid_commitments: 0, savings_allocated: 500_000, savings_reserved: 0,
  protected: 500_000, safe_to_spend: 2_500_000, funding_shortfall: 0, days_remaining: 10, daily_budget: 250_000, spent_today: 0,
  remaining_today: 250_000, is_overspent_today: false, overspent_amount_today: 0, subsequent_daily_budget: 250_000,
  is_period_exhausted: false, engine: 'deterministic',
};
const movement = (id: string, reason: string | null): SavingsMovementResponse => ({
  id, kind: reason ? 'withdrawal' : 'deposit', amount: 60_000, reason, balance_after: 500_000, goal_title: 'Mua laptop', date: TODAY,
  created_at: `${TODAY}T02:00:00.000Z`,
});
const lost = () => new ApiError({ code: 'NETWORK_UNAVAILABLE', message: 'lost', retryable: true, userMessage: 'Mất mạng.' });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function setup(overrides: object) {
  const apiClient = {
    getBudgetSummary: jest.fn(async () => ({ data: summary, fromCache: false, ledgerRevision: 1 })),
    getActiveGoal: jest.fn(async () => ({ data: goal, fromCache: false, ledgerRevision: 1 })),
    listTransactions: jest.fn(async () => ({
      data: { items: [], total: 0, total_income: 0, total_expense: 0 }, fromCache: false, ledgerRevision: 1,
    })),
    listSavingsMovements: jest.fn(async () => []),
    ...overrides,
  } as unknown as CarentaApiClient;
  let snapshot = {
    isApiConfigured: true, status: 'authenticated', error: null, canRetryRestore: false,
    student: { id: 'student-1', email: 'sv@example.com', role: 'authenticated', authMode: 'supabase_jwt' },
  } as unknown as AuthSnapshot;
  const listeners = new Set<() => void>();
  const runtime = {
    apiClient, getSnapshot: () => snapshot, restore: async () => {},
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as unknown as CarentaRuntime;
  const signOut = () => {
    snapshot = { ...snapshot, status: 'signed_out', student: null } as AuthSnapshot;
    listeners.forEach((listener) => listener());
  };
  return { runtime, signOut };
}

function Probe() {
  const { savingsMovements, savingsHistoryError, refreshSavingsMovements } = useLedger();
  return (
    <>
      <Text testID="history">{savingsMovements === null ? 'none' : savingsMovements.map(({ id, reason }) => reason ?? id).join('|')}</Text>
      <Text testID="error">{savingsHistoryError ?? 'none'}</Text>
      <Text testID="refresh" onPress={() => void refreshSavingsMovements()}>refresh</Text>
    </>
  );
}
const app = (runtime: CarentaRuntime, children: React.ReactNode) => (
  <AuthProvider runtime={runtime}><LedgerProvider initialDate={TODAY}>{children}</LedgerProvider></AuthProvider>
);

describe('savings history of a server account', () => {
  it('leaves nothing of the student behind after a sign-out, also when an answer arrives late', async () => {
    const late = deferred<SavingsMovementResponse[]>();
    const listSavingsMovements = jest.fn().mockResolvedValueOnce([movement('m1', 'Khám bệnh')]).mockReturnValue(late.promise);
    const { runtime, signOut } = setup({ listSavingsMovements });
    await render(app(runtime, <Probe />));
    await waitFor(() => expect(screen.getByTestId('history')).toHaveTextContent('Khám bệnh'));

    await fireEvent.press(screen.getByTestId('refresh'));
    await act(async () => signOut());
    await waitFor(() => expect(screen.getByTestId('history')).toHaveTextContent('none'));
    await act(async () => late.resolve([movement('m2', 'Việc gia đình')]));
    expect(screen.getByTestId('history')).toHaveTextContent('none');
  });

  it('ignores an older answer that arrives after a newer one', async () => {
    const older = deferred<SavingsMovementResponse[]>();
    const listSavingsMovements = jest.fn().mockReturnValueOnce(older.promise).mockResolvedValue([movement('new', null)]);
    const { runtime } = setup({ listSavingsMovements });
    await render(app(runtime, <Probe />));
    await waitFor(() => expect(listSavingsMovements).toHaveBeenCalledTimes(1));
    await fireEvent.press(screen.getByTestId('refresh'));
    await waitFor(() => expect(screen.getByTestId('history')).toHaveTextContent('new'));
    await act(async () => older.resolve([movement('old', null)]));
    expect(screen.getByTestId('history')).toHaveTextContent('new');
  });

  it('says when the history could not be refreshed, keeps the last one, and can try again', async () => {
    const listSavingsMovements = jest.fn().mockResolvedValue([movement('m1', 'Khám bệnh')]);
    const { runtime } = setup({ listSavingsMovements });
    await render(app(runtime, <><Probe /><PiggyBankScreen today={TODAY} /></>));
    expect(await screen.findByText('Rút: Khám bệnh')).toBeVisible();
    expect(screen.getByText('Cất 50.000 ₫ vào heo')).toBeVisible();

    listSavingsMovements.mockRejectedValueOnce(lost());
    await fireEvent.press(screen.getByTestId('refresh'));
    expect(await screen.findByText(/Lịch sử có thể chưa mới nhất\. Mất mạng\./)).toBeVisible();
    expect(screen.getByText('Rút: Khám bệnh')).toBeVisible();
    // An outdated history must not ask for a deposit that may already have been made.
    expect(screen.queryByText('Cất 50.000 ₫ vào heo')).toBeNull();

    await fireEvent.press(screen.getByTestId('savings-history-retry'));
    await waitFor(() => expect(screen.queryByTestId('savings-history-error')).toBeNull());
    expect(screen.getByText('Cất 50.000 ₫ vào heo')).toBeVisible();
  });
});

describe('deposit form', () => {
  it('repeats a deposit with the same key after a lost answer, and uses a new key for another amount', async () => {
    const allocateToActiveGoal = jest.fn(async (_payload: GoalAllocationRequest) => goal);
    allocateToActiveGoal.mockRejectedValueOnce(lost()).mockRejectedValueOnce(lost());
    const { runtime } = setup({ allocateToActiveGoal });
    await render(app(runtime, <PiggyBankScreen today={TODAY} />));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Đút heo' })).toBeEnabled());
    await fireEvent.press(screen.getByRole('button', { name: 'Đút heo' }));
    await fireEvent.changeText(screen.getByLabelText('Số tiền đút heo'), '70000');
    const confirm = () => fireEvent.press(screen.getByRole('button', { name: 'Xác nhận đút heo' }));

    await confirm();
    expect(await screen.findByText('Mất mạng.')).toBeVisible();
    await confirm();
    await waitFor(() => expect(allocateToActiveGoal).toHaveBeenCalledTimes(2));
    await screen.findByText('Mất mạng.');
    await fireEvent.changeText(screen.getByLabelText('Số tiền đút heo'), '80000');
    await confirm();
    await waitFor(() => expect(allocateToActiveGoal).toHaveBeenCalledTimes(3));

    const [first, second, third] = allocateToActiveGoal.mock.calls.map(([payload]) => payload);
    expect(first).toEqual({ amount: 70_000, idempotency_key: expect.any(String) });
    expect(second).toEqual(first);
    expect(third.amount).toBe(80_000);
    expect(third.idempotency_key).not.toBe(first.idempotency_key);
  });
});
