import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';
import type { BudgetConfigRequest, BudgetSummaryResponse, GoalAllocationRequest, GoalResponse, SavingsMovementResponse, TransactionCreate, TransactionResponse } from '../src/api/contracts';
import { ApiError } from '../src/api/errors';
import { AuthProvider } from '../src/auth/AuthContext';
import { LedgerProvider, useLedger } from '../src/context/LedgerContext';
import { newFixedItem, SALARY_ID } from '../src/planner/fixedItems';
import { PlannerProvider, usePlanner } from '../src/planner/PlannerContext';
import { EMPTY_PLANNER_DATA, type PlannedEntry, type PlannerData } from '../src/planner/types';
import { DEFAULT_STUDENT_PROFILE } from '../src/profile/studentProfile';
import type { AuthSnapshot, CarentaRuntime } from '../src/runtime/carentaRuntime';
import { DayCloseProvider, useOptionalDayClose } from '../src/savings/DayCloseContext';
import * as goalModule from '../src/savings/goal';
import { SessionProvider, useOptionalSession } from '../src/session/SessionContext';

jest.mock('../src/planner/reminders', () => ({
  ...jest.requireActual<object>('../src/planner/reminders'),
  syncHabitReminders: jest.fn(async () => {}), cancelPlannerReminders: jest.fn(async () => {}),
}));

const TODAY = '2026-12-22';
const lost = () => new ApiError({ code: 'NETWORK_UNAVAILABLE', message: 'lost', retryable: true, userMessage: 'Mất mạng.' });

/** Behaves like the FastAPI ledger for what these tests need, idempotency keys included. */
function makeServer(options: { hasGoal?: boolean } = {}) {
  const state = {
    payday: 1, unpaid: 0, reserved: 0, revision: 1, allocated: 500_000,
    transactions: [] as TransactionResponse[], movements: [] as (SavingsMovementResponse & { key: string })[],
  };
  const net = () => state.transactions.reduce((sum, tx) => sum + (tx.kind === 'income' ? tx.amount : -tx.amount), 0);
  const read = <T,>(data: T) => ({ data, fromCache: false as const, ledgerRevision: state.revision });
  const goal = (): GoalResponse => ({
    id: 'g1', title: 'Laptop', target_amount: 2_000_000, deadline: '2027-01-21', allocated_amount: state.allocated, remaining_target: 1_500_000,
    saving_days: 30, suggested_daily_saving: 50_000, status: 'on_track', is_completed: false, created_at: '2026-12-01T00:00:00.000Z',
  });
  const summary = (): BudgetSummaryResponse => {
    const cash = 2_000_000 + net();
    const allocated = options.hasGoal === false ? 0 : state.allocated;
    const free = cash - state.unpaid - allocated - state.reserved;
    return {
      cash, total_income: 0, total_expense: 0, unpaid_commitments: state.unpaid, savings_allocated: allocated, savings_reserved: state.reserved,
      protected: state.unpaid + allocated, safe_to_spend: Math.max(0, free), funding_shortfall: Math.max(0, -free), days_remaining: 10,
      payday: state.payday, daily_budget: Math.max(0, Math.floor(free / 10)), spent_today: 0, remaining_today: 0, is_overspent_today: false,
      overspent_amount_today: 0, subsequent_daily_budget: 0, is_period_exhausted: false, engine: 'deterministic',
    };
  };
  const api = {
    getBudgetSummary: jest.fn(async () => read(summary())),
    getActiveGoal: jest.fn(async () => {
      if (options.hasGoal === false) throw new ApiError({ code: 'SERVER_ERROR', message: 'x', status: 500, retryable: false });
      return read(goal());
    }),
    listTransactions: jest.fn(async () => read({ items: [...state.transactions], total: 0, total_income: 0, total_expense: 0 })),
    listSavingsMovements: jest.fn(async () => [...state.movements]),
    configureBudget: jest.fn(async (config: BudgetConfigRequest) => {
      state.payday = config.payday ?? state.payday;
      state.unpaid = config.unpaid_commitments ?? state.unpaid;
      state.reserved = config.savings_reserved ?? state.reserved;
      state.revision += 1;
      return { status: 'ok', message: '' };
    }),
    createTransaction: jest.fn(async (payload: TransactionCreate) => {
      const tx: TransactionResponse = { ...payload, id: `t${state.transactions.length}`, created_at: `${TODAY}T01:00:00.000Z` };
      state.transactions.push(tx);
      if (payload.is_fixed && payload.kind === 'expense') state.unpaid -= Math.min(payload.amount, state.unpaid);
      state.revision += 1;
      return tx;
    }),
    allocateToActiveGoal: jest.fn(async ({ amount, idempotency_key: key }: GoalAllocationRequest, date: string) => {
      if (!state.movements.some((item) => item.key === key)) {
        state.allocated += amount;
        state.revision += 1;
        state.movements.unshift({
          key: key ?? '', id: `m-${key}`, kind: 'deposit', amount, reason: null, balance_after: state.allocated, goal_title: 'Laptop', date,
          created_at: `${TODAY}T01:00:00.000Z`,
        });
      }
      return goal();
    }),
  };
  return { api, state };
}

function Probe() {
  const { remainingBalance, dailyBudgetLimit, payday, unpaidCommitments, refreshBudgetAndGoal } = useLedger();
  const { postingError } = usePlanner();
  const dayClose = useOptionalDayClose();
  return (
    <>
      <Text testID="budget">{`${remainingBalance} ${dailyBudgetLimit} ${payday} ${unpaidCommitments}`}</Text>
      <Text testID="error">{dayClose?.error ?? postingError ?? 'none'}</Text>
      <Text testID="streak">{String(dayClose?.streak.current)}</Text>
      <Text testID="refresh" onPress={() => void refreshBudgetAndGoal()}>refresh</Text>
      <Text testID="retry" onPress={() => dayClose?.retry()}>retry</Text>
    </>
  );
}

function Account() {
  const session = useOptionalSession()!;
  return (
    <LedgerProvider
      initialTransactions={[]} plans={session.initialPlanner.plans} hasFixedItems={session.initialPlanner.hasFixedItems}
      pastLimits={session.dayClose.limits}
    >
      <PlannerProvider><DayCloseProvider><Probe /></DayCloseProvider></PlannerProvider>
    </LedgerProvider>
  );
}

let documents: Map<string, unknown>;
const planner = () => documents.get('planner-s1') as PlannerData;
const closedThrough = () => (documents.get('session-s1') as { dayClose: { closedThrough: string } }).dayClose.closedThrough;
async function open(apiClient: object, plans: PlannedEntry[] = []) {
  documents = new Map<string, unknown>([
    ['session-s1', {
      version: 1, profile: DEFAULT_STUDENT_PROFILE, signedIn: true, dailySpendTargetVnd: null,
      dayClose: { autoSave: true, closedThrough: '2026-12-20', limits: {}, unseen: [], pending: [] },
    }],
    ['planner-s1', { ...EMPTY_PLANNER_DATA, lastAnalyzedAt: `${TODAY}T00:00:00.000Z`, hasFixedItems: true, plans }],
  ]);
  const snapshot = {
    isApiConfigured: true, status: 'authenticated', error: null, canRetryRestore: false,
    student: { id: 's1', email: 'sv@example.com', role: 'authenticated', authMode: 'supabase_jwt' },
  } as unknown as AuthSnapshot;
  const runtime = { apiClient, getSnapshot: () => snapshot, subscribe: () => () => {}, restore: async () => {} } as unknown as CarentaRuntime;
  const store = {
    read: async (name: string) => documents.get(name) ?? null,
    write: async (name: string, value: unknown) => {
      documents.set(name, value);
    },
  };
  await render(
    <AuthProvider runtime={runtime}><SessionProvider store={store} fallback={() => null}><Account /></SessionProvider></AuthProvider>
  );
}
beforeEach(() => jest.spyOn(goalModule, 'todayInVietnam').mockReturnValue(TODAY));
afterEach(() => jest.restoreAllMocks());

it('saves the finished day on the server once, also when the first answer is lost', async () => {
  const { api, state } = makeServer();
  const allocate = api.allocateToActiveGoal.getMockImplementation()!;
  api.allocateToActiveGoal.mockImplementationOnce(async (payload, date) => {
    await allocate(payload, date);
    throw lost();
  });
  await open(api);
  await waitFor(() => expect(screen.getByTestId('error')).toHaveTextContent('Mất mạng.'));
  expect(closedThrough()).toBe('2026-12-20');

  await fireEvent.press(screen.getByTestId('retry'));
  await waitFor(() => expect(closedThrough()).toBe('2026-12-21'));
  // The goal and the history are read again first, so the money that did arrive is not sent twice.
  for (const call of api.allocateToActiveGoal.mock.calls) {
    expect(call).toEqual([{ amount: 48_388, idempotency_key: 'auto-2026-12-21' }, '2026-12-21']);
  }
  expect(state.allocated).toBe(548_388);
  await waitFor(() => expect(screen.getByTestId('streak')).toHaveTextContent('1'));
});

it('keeps saying that a day is not settled while reading again fails', async () => {
  const { api } = makeServer();
  api.allocateToActiveGoal.mockRejectedValue(lost());
  await open(api);
  await waitFor(() => expect(screen.getByTestId('error')).toHaveTextContent('Mất mạng.'));
  api.listSavingsMovements.mockRejectedValue(lost());
  await fireEvent.press(screen.getByTestId('retry'));
  await waitFor(() => expect(screen.getByTestId('error')).toHaveTextContent(/Chưa đọc lại được dữ liệu/));
  expect(closedThrough()).toBe('2026-12-20');
});

it('says when the goal and the history still disagree after reading both again', async () => {
  const { api, state } = makeServer();
  await api.allocateToActiveGoal({ amount: 1_000, idempotency_key: 'k' }, '2026-12-19');
  state.allocated += 5_000;
  await open(api);
  await waitFor(() => expect(screen.getByTestId('error')).toHaveTextContent(/chưa khớp với lịch sử/));
  expect(closedThrough()).toBe('2026-12-20');
  expect(api.allocateToActiveGoal).toHaveBeenCalledTimes(1);
});

it('sends the budget again when only an old reserve came back', async () => {
  const { api, state } = makeServer();
  state.reserved = 100_000;
  await open(api);
  await waitFor(() => expect(state.reserved).toBe(0));
  state.reserved = 70_000;
  state.revision += 1;
  await fireEvent.press(screen.getByTestId('refresh'));
  await waitFor(() => expect(api.configureBudget).toHaveBeenCalledTimes(2));
  expect(state.reserved).toBe(0);
});

it('does not close a day while the goal cannot be read', async () => {
  const { api } = makeServer({ hasGoal: false });
  await open(api);
  await waitFor(() => expect(screen.getByTestId('budget')).toHaveTextContent('2000000 200000 1 0'));
  expect(closedThrough()).toBe('2026-12-20');
  expect(api.allocateToActiveGoal).not.toHaveBeenCalled();
});

it('tells the server the payday and the bills that are left, once', async () => {
  const { api, state } = makeServer();
  state.reserved = 300_000;
  const salary = { ...newFixedItem(SALARY_ID, { title: 'Lương', kind: 'income', amountVnd: 6_000_000, monthDay: 25 }, TODAY) };
  const rent = newFixedItem('f1', { title: 'Trọ', kind: 'expense', amountVnd: 400_000, monthDay: 23 }, TODAY);
  await open(api, [salary, rent]);
  await waitFor(() => expect(state).toMatchObject({ payday: 25, unpaid: 400_000, reserved: 0 }));
  await waitFor(() => expect(screen.getByTestId('budget')).toHaveTextContent(/ 25 400000$/));
  expect(api.configureBudget).toHaveBeenCalledTimes(1);
});

it('records a bill that is due without counting it twice', async () => {
  const { api, state } = makeServer();
  state.unpaid = 400_000;
  const rent = newFixedItem('f1', { title: 'Trọ', kind: 'expense', amountVnd: 400_000, monthDay: 22 }, '2026-12-01');
  await open(api, [rent]);
  await waitFor(() => expect(planner().plans[0].postedDates).toEqual([TODAY]));
  expect(api.createTransaction).toHaveBeenCalledWith(expect.objectContaining({ is_fixed: true, amount: 400_000, idempotency_key: `plan-f1-${TODAY}` }));
  await waitFor(() => expect(closedThrough()).toBe('2026-12-21'));
  await waitFor(() => expect(screen.getByTestId('budget')).toHaveTextContent(/^\d+ \d+ 1 0$/));
  expect(state.unpaid).toBe(0);
  expect(api.configureBudget).not.toHaveBeenCalled();
});

it('says when the server did not take the payday', async () => {
  const { api } = makeServer();
  api.configureBudget.mockRejectedValue(lost());
  await open(api, [newFixedItem(SALARY_ID, { title: 'Lương', kind: 'income', amountVnd: 1_000, monthDay: 25 }, TODAY)]);
  await waitFor(() => expect(screen.getByTestId('error')).toHaveTextContent('Chưa cập nhật được ngày lương và khoản cố định. Mất mạng.'));
});

it('does not count what was in the jar before the goal as a day of the streak', async () => {
  const { api, state } = makeServer();
  await api.allocateToActiveGoal({ amount: 1_000, idempotency_key: 'setup' }, '2026-11-30');
  await open(api);
  await waitFor(() => expect(closedThrough()).toBe('2026-12-21'));
  await waitFor(() => expect(screen.getByTestId('streak')).toHaveTextContent('1'));
  expect(state.movements).toHaveLength(2);
});

it('settles yesterday even when an entry of today cannot be written', async () => {
  const { api } = makeServer();
  api.createTransaction.mockRejectedValue(lost());
  await open(api, [newFixedItem('f1', { title: 'Trọ', kind: 'expense', amountVnd: 1_000, monthDay: 22 }, TODAY)]);
  await waitFor(() => expect(closedThrough()).toBe('2026-12-21'));
  expect(planner().plans[0].postedDates).toEqual([]);
});

it('waits for an entry of yesterday, which belongs to that day', async () => {
  const { api } = makeServer();
  api.createTransaction.mockRejectedValue(lost());
  await open(api, [newFixedItem('f1', { title: 'Trọ', kind: 'expense', amountVnd: 1_000, monthDay: 21 }, '2026-12-01')]);
  await waitFor(() => expect(screen.getByTestId('error')).toHaveTextContent(/Mất mạng/));
  expect(closedThrough()).toBe('2026-12-20');
});
