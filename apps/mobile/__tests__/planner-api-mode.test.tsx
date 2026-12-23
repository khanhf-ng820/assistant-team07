import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';
import type { BudgetSummaryResponse, ChatAction, GoalResponse, TransactionCreate } from '../src/api/contracts';
import { ApiError } from '../src/api/errors';
import StatsScreen from '../app/(tabs)/stats';
import { AuthProvider } from '../src/auth/AuthContext';
import { AiChatboxScreen } from '../src/components/ai-chat/AiChatboxScreen';
import { NotificationInboxScreen } from '../src/components/notifications/NotificationInboxScreen';
import { HabitSuggestionList } from '../src/components/planner/HabitSuggestionList';
import { PlanPostingNotice } from '../src/components/planner/PlanPostingNotice';
import { WelcomeSetupScreen } from '../src/components/session/WelcomeSetupScreen';
import { LedgerProvider, useLedger } from '../src/context/LedgerContext';
import { useVoiceCapture, VoiceCaptureProvider } from '../src/context/VoiceCaptureContext';
import { PlannerProvider, usePlanner } from '../src/planner/PlannerContext';
import { cancelPlannerReminders } from '../src/planner/reminders';
import { EMPTY_PLANNER_DATA, type Habit, type PlannedEntry, type PlannerData } from '../src/planner/types';
import { DEFAULT_STUDENT_PROFILE } from '../src/profile/studentProfile';
import type { AuthSnapshot, CarentaApiClient, CarentaRuntime } from '../src/runtime/carentaRuntime';
import * as goalModule from '../src/savings/goal';
import { SessionProvider } from '../src/session/SessionContext';
import type { JsonStore } from '../src/storage/jsonStore';
import { useSession } from './helpers/session';

const mockPush = jest.fn();
const mockRouter = { push: mockPush };
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  usePathname: () => '/stats',
  useFocusEffect: (effect: () => void | (() => void)) => jest.requireActual<typeof import('react')>('react').useEffect(effect, [effect]),
}));

jest.mock('../src/planner/reminders', () => ({
  ...jest.requireActual<object>('../src/planner/reminders'),
  syncHabitReminders: jest.fn(async () => {}),
  cancelPlannerReminders: jest.fn(async () => {}),
}));

const TODAY = '2026-12-22'; // Thứ ba
const ALL = [0, 1, 2, 3, 4, 5, 6] as const;
const habit = (extra: Partial<Habit> = {}): Habit => ({
  id: 'h1', title: 'Gửi xe', categoryId: 'transport', amountVnd: 2_000, weekdays: ALL, partOfDay: 'morning',
  source: 'user', status: 'active', updatedAt: '2026-12-01T00:00:00.000Z', ...extra,
});
const plan = (extra: Partial<PlannedEntry> = {}): PlannedEntry => ({
  id: 'p1', title: 'Đi xe bus', kind: 'expense', categoryId: 'transport', amountVnd: 6_000, startDate: TODAY,
  endDate: TODAY, weekdays: ALL, source: 'user', skippedDates: [], postedDates: [], ...extra,
});
const summary = (extra: Partial<BudgetSummaryResponse> = {}): BudgetSummaryResponse => ({
  cash: 3_000_000, total_income: 3_000_000, total_expense: 0, unpaid_commitments: 0, savings_allocated: 0,
  savings_reserved: 0, protected: 0, safe_to_spend: 3_000_000, funding_shortfall: 0, days_remaining: 10,
  daily_budget: 300_000, spent_today: 0, remaining_today: 300_000, is_overspent_today: false, overspent_amount_today: 0,
  subsequent_daily_budget: 300_000, is_period_exhausted: false, engine: 'deterministic', ...extra,
});
const offline = () => new ApiError({ code: 'NETWORK_UNAVAILABLE', message: 'offline', retryable: false, userMessage: 'Mất mạng.' });
const large = () =>
  new ApiError({ code: 'LARGE_AMOUNT_CONFIRMATION_REQUIRED', message: 'large', status: 422, retryable: false, userMessage: 'Khoản này lớn bất thường.' });

let documents: Map<string, unknown>;
let store: JsonStore;
const planner = () => documents.get('planner-student-1') as PlannerData;
const session = () => documents.get('session-student-1') as { signedIn: boolean; dailySpendTargetVnd: number | null; profile: { fullName: string } };

function makeClient(overrides: Partial<CarentaApiClient> = {}) {
  let count = 0;
  const createTransaction = jest.fn(async (payload: TransactionCreate) => {
    // Same rule as the server (validation.py): a large expense needs an explicit confirmation.
    if (payload.amount >= 5_000_000 && !payload.confirm_large_amount) throw large();
    count += 1;
    return { ...payload, id: `tx-${count}`, note: payload.note ?? null, created_at: `${TODAY}T01:00:00.000Z` };
  });
  return {
    getBudgetSummary: jest.fn(async () => ({ data: summary(), fromCache: false as const, ledgerRevision: 1 })),
    getActiveGoal: jest.fn(async () => {
      throw new ApiError({ code: 'NOT_FOUND', message: 'none', status: 404, retryable: false });
    }),
    listTransactions: jest.fn(async () => ({
      data: { items: [], total: 0, total_income: 0, total_expense: 0 }, fromCache: false as const, ledgerRevision: 1,
    })),
    configureBudget: jest.fn(async () => ({})),
    setActiveGoal: jest.fn(async (payload: { title: string; target_amount: number; deadline: string }): Promise<GoalResponse> => ({
      id: 'goal-1', ...payload, allocated_amount: 0, remaining_target: payload.target_amount, saving_days: 300,
      suggested_daily_saving: 40_000, status: 'on_track', is_completed: false, created_at: `${TODAY}T00:00:00.000Z`,
    })),
    createTransaction,
    ...overrides,
  } as unknown as CarentaApiClient & { createTransaction: typeof createTransaction; configureBudget: jest.Mock; setActiveGoal: jest.Mock };
}

/** A signed-in API account whose sign-out really changes the auth state. */
function makeRuntime(apiClient: CarentaApiClient) {
  const signedIn: AuthSnapshot = {
    isApiConfigured: true, status: 'authenticated', error: null, canRetryRestore: false,
    student: { id: 'student-1', email: 'sv@example.com', role: 'authenticated', authMode: 'supabase_jwt' },
  } as unknown as AuthSnapshot;
  let snapshot = signedIn;
  const listeners = new Set<() => void>();
  const set = (next: AuthSnapshot) => {
    snapshot = next;
    listeners.forEach((listener) => listener());
  };
  const signOut = jest.fn(async () => set({ ...signedIn, status: 'signed_out', student: null } as AuthSnapshot));
  const runtime = {
    apiClient, signOut, getSnapshot: () => snapshot, restore: async () => {},
    signIn: async () => set(signedIn),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as unknown as CarentaRuntime;
  return { runtime, signOut, signIn: () => runtime.signIn('sv@example.com', 'x') };
}

function Account({ children }: { children: React.ReactNode }) {
  const current = useSession();
  return (
    <LedgerProvider initialTransactions={[]} dailySpendTargetVnd={current.dailySpendTargetVnd}>
      <Text testID="needs-setup">{String(current.needsSetup)}</Text>
      <Text testID="sign-out" onPress={() => void current.signOut().catch(() => {})}>out</Text>
      <Text
        testID="two-changes"
        onPress={() => {
          void current.setDailySpendTarget(150_000);
          void current.saveProfile({ ...DEFAULT_STUDENT_PROFILE, fullName: 'Tên mới' });
        }}
      >
        both
      </Text>
      {children}
    </LedgerProvider>
  );
}

const app = (runtime: CarentaRuntime, children: React.ReactNode) => (
  <AuthProvider runtime={runtime}>
    <SignedInOnly>
      <SessionProvider store={store} fallback={({ status }) => <Text testID="session-state">{status}</Text>}>
        <Account>{children}</Account>
      </SessionProvider>
    </SignedInOnly>
  </AuthProvider>
);

function SignedInOnly({ children }: { children: React.ReactNode }) {
  const { useAuth } = jest.requireActual<typeof import('../src/auth/AuthContext')>('../src/auth/AuthContext');
  return useAuth().status === 'authenticated' ? children : <Text testID="sign-in-gate">gate</Text>;
}

function PlannerView() {
  const value = usePlanner();
  const { historyTransactions, isBudgetReadOnly, toastMessage, refreshBudgetAndGoal } = useLedger();
  return (
    <>
      <HabitSuggestionList planner={value} onMessage={() => {}} />
      <PlanPostingNotice planner={value} />
      <Text testID="rows">{historyTransactions.map((row) => `${row.note} ${row.amount}`).join('|')}</Text>
      <Text testID="read-only">{String(isBudgetReadOnly)}</Text>
      <Text testID="toast">{toastMessage ?? 'none'}</Text>
      <Text testID="refresh" onPress={() => void refreshBudgetAndGoal()}>refresh</Text>
    </>
  );
}
const plannerView = <PlannerProvider><PlannerView /></PlannerProvider>;

function save(data: Partial<PlannerData> = {}) {
  documents.set('session-student-1', { version: 1, profile: DEFAULT_STUDENT_PROFILE, signedIn: true, dailySpendTargetVnd: null });
  documents.set('planner-student-1', { ...EMPTY_PLANNER_DATA, lastAnalyzedAt: `${TODAY}T00:00:00.000Z`, ...data });
}

beforeEach(() => {
  documents = new Map();
  store = {
    read: async (name) => documents.get(name) ?? null,
    write: async (name, value) => {
      // A real disk answers later, which is when overlapping changes used to get lost.
      await new Promise((resolve) => setTimeout(resolve, 5));
      documents.set(name, value);
    },
  };
  mockPush.mockClear();
  jest.spyOn(goalModule, 'todayInVietnam').mockReturnValue(TODAY);
});
afterEach(() => jest.restoreAllMocks());

describe('read-only budget', () => {
  it('blocks confirming, editing and automatic posting until the server budget is back', async () => {
    save({ habits: [habit()], plans: [plan()] });
    const client = makeClient();
    jest.mocked(client.getBudgetSummary).mockResolvedValue({ data: summary(), fromCache: true, error: offline() } as never);
    await render(app(makeRuntime(client).runtime, plannerView));

    const confirm = await screen.findByTestId(`suggestion-confirm-h1:${TODAY}`);
    expect(screen.getByTestId('read-only')).toHaveTextContent('true');
    expect(confirm).toBeDisabled();
    expect(screen.getByTestId(`suggestion-edit-h1:${TODAY}`)).toBeDisabled();
    expect(screen.getByTestId('suggestions-read-only')).toBeVisible();
    // The due plan simply waits; it is not reported as a failed write.
    expect(screen.queryByTestId('plan-posting-notice')).toBeNull();
    await fireEvent.press(confirm);
    expect(client.createTransaction).not.toHaveBeenCalled();
    // Declining only changes this phone, so it stays possible.
    expect(screen.getByTestId(`suggestion-dismiss-h1:${TODAY}`)).toBeEnabled();

    jest.mocked(client.getBudgetSummary).mockResolvedValue({ data: summary(), fromCache: false, ledgerRevision: 2 } as never);
    await fireEvent.press(screen.getByTestId('refresh'));
    await waitFor(() => expect(planner().plans[0].postedDates).toEqual([TODAY]));
    expect(client.createTransaction).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId(`suggestion-confirm-h1:${TODAY}`)).toBeEnabled();
  });

  it('shows no sample money while the server budget has never been read', async () => {
    save();
    const client = makeClient();
    jest.mocked(client.getBudgetSummary).mockRejectedValue(offline());
    await render(app(makeRuntime(client).runtime, <PlannerProvider><NotificationInboxScreen /><AiChatboxScreen /></PlannerProvider>));
    await fireEvent.changeText(await screen.findByTestId('ai-chat-input'), 'Đổi mức chi mỗi ngày thành 150k');
    await fireEvent.press(screen.getByTestId('ai-chat-send-button'));
    expect(await screen.findByTestId('action-confirm')).toBeDisabled();
    expect(screen.getByText('150.000 ₫')).toBeVisible();
    expect(screen.queryByText('Tổng kết hôm nay')).toBeNull();
    expect(screen.queryByText('Hôm qua chưa ghi khoản nào')).toBeNull();
  });

  it('disables a chat proposal that writes money but not one that stays on this phone', async () => {
    save();
    const client = makeClient();
    jest.mocked(client.getBudgetSummary).mockRejectedValue(offline());
    await render(app(makeRuntime(client).runtime, <PlannerProvider><AiChatboxScreen /></PlannerProvider>));
    const say = async (text: string) => {
      await fireEvent.changeText(await screen.findByTestId('ai-chat-input'), text);
      await fireEvent.press(screen.getByTestId('ai-chat-send-button'));
    };
    await say('ăn phở 45k');
    expect(await screen.findByTestId('action-confirm')).toBeDisabled();
    expect(screen.getByTestId('action-edit')).toBeDisabled();
    expect(await screen.findByTestId('action-read-only')).toBeVisible();
    await fireEvent.press(screen.getByTestId('action-cancel'));

    await say('Sáng thứ 3 hay ăn cơm sườn 35k');
    const confirm = await screen.findByTestId('action-confirm');
    expect(confirm).toBeEnabled();
    await fireEvent.press(confirm);
    await waitFor(() => expect(planner().habits).toHaveLength(1));
    expect(client.createTransaction).not.toHaveBeenCalled();
  });
});

describe('large amounts', () => {
  it('asks twice before recording a large suggestion, with the same key', async () => {
    save({ habits: [habit({ title: 'Học phí', amountVnd: 6_000_000 })] });
    const client = makeClient();
    await render(app(makeRuntime(client).runtime, plannerView));
    const id = `suggestion-confirm-h1:${TODAY}`;
    await fireEvent.press(await screen.findByTestId(id));
    expect(await screen.findByText('Khoản này lớn bất thường.')).toBeVisible();
    expect(planner().resolvedSuggestions).toEqual([]);

    expect(screen.getByTestId(id)).toHaveTextContent('Xác nhận khoản lớn');
    await fireEvent.press(screen.getByTestId(id));
    await waitFor(() => expect(planner().resolvedSuggestions).toEqual([`h1:${TODAY}`]));
    const [first, second] = client.createTransaction.mock.calls.map(([payload]) => payload);
    expect(first).not.toHaveProperty('confirm_large_amount');
    expect(second).toEqual({ ...first, confirm_large_amount: true });
  });

  it('asks again when the amount changes in the edit sheet', async () => {
    save({ habits: [habit({ title: 'Học phí', amountVnd: 6_000_000 })] });
    const client = makeClient();
    await render(app(makeRuntime(client).runtime, plannerView));
    await fireEvent.press(await screen.findByTestId(`suggestion-edit-h1:${TODAY}`));
    await fireEvent.press(screen.getByTestId('suggestion-editor-submit'));
    expect(await screen.findByText('Xác nhận khoản lớn')).toBeVisible();
    await fireEvent.changeText(screen.getByTestId('suggestion-amount'), '7.000.000');
    expect(screen.queryByText('Xác nhận khoản lớn')).toBeNull();
    await fireEvent.press(screen.getByTestId('suggestion-editor-submit'));
    await fireEvent.press(await screen.findByText('Xác nhận khoản lớn'));
    await waitFor(() => expect(planner().resolvedSuggestions).toHaveLength(1));
    expect(client.createTransaction.mock.calls.map(([payload]) => [payload.amount, payload.confirm_large_amount])).toEqual([
      [6_000_000, undefined], [7_000_000, undefined], [7_000_000, true],
    ]);
  });

  it('holds a large planned entry for confirmation without blocking the others', async () => {
    save({ plans: [plan({ id: 'big', title: 'Học phí', amountVnd: 6_000_000 }), plan()] });
    const client = makeClient();
    await render(app(makeRuntime(client).runtime, plannerView));
    await waitFor(() => expect(planner().plans[1].postedDates).toEqual([TODAY]));
    expect(planner().plans[0].postedDates).toEqual([]);

    await fireEvent.press(await screen.findByTestId('confirm-large-plan-big'));
    await waitFor(() => expect(planner().plans[0].postedDates).toEqual([TODAY]));
    expect(client.createTransaction.mock.calls.at(-1)?.[0]).toMatchObject({ amount: 6_000_000, confirm_large_amount: true });
    await waitFor(() => expect(screen.queryByTestId('plan-posting-notice')).toBeNull());
  });
});

describe('planned entries and the end of a session', () => {
  it('stops after the entry in flight when the student signs out, and stays silent', async () => {
    save({ plans: [plan(), plan({ id: 'p2', title: 'Trà sữa' })] });
    let finish: () => void = () => {};
    const client = makeClient();
    const create = client.createTransaction.getMockImplementation()!;
    client.createTransaction.mockImplementation(async (payload) => {
      await new Promise<void>((resolve) => { finish = resolve; });
      return create(payload);
    });
    const { runtime } = makeRuntime(client);
    await render(app(runtime, plannerView));
    await waitFor(() => expect(client.createTransaction).toHaveBeenCalledTimes(1));
    await fireEvent.press(screen.getByTestId('sign-out'));
    expect(await screen.findByTestId('sign-in-gate')).toBeVisible();
    // Reminders name the student's habits, so they leave with the account.
    expect(cancelPlannerReminders).toHaveBeenCalled();

    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
    await act(async () => {
      finish();
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    // The write that reached the server is remembered; the next one waits for the next sign-in.
    expect(planner().plans.map(({ postedDates }) => postedDates)).toEqual([[TODAY], []]);
    expect(client.createTransaction).toHaveBeenCalledTimes(1);
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('counts an entry the student already deleted as handled', async () => {
    save({ plans: [plan(), plan({ id: 'p2', title: 'Trà sữa' })] });
    const client = makeClient();
    client.createTransaction.mockRejectedValueOnce(
      new ApiError({ code: 'IDEMPOTENCY_KEY_DELETED', message: 'deleted', status: 410, retryable: false })
    );
    await render(app(makeRuntime(client).runtime, plannerView));
    await waitFor(() => expect(planner().plans.map(({ postedDates }) => postedDates)).toEqual([[TODAY], [TODAY]]));
    expect(await screen.findByText('Đã ghi 1 khoản theo lịch')).toBeTruthy();
    expect(screen.getByTestId('rows')).toHaveTextContent('Trà sữa 6000');
  });
});

describe('session changes', () => {
  it('keeps both of two changes made at the same time', async () => {
    save();
    await render(app(makeRuntime(makeClient()).runtime, null));
    await fireEvent.press(await screen.findByTestId('two-changes'));
    await waitFor(() => expect(session()).toMatchObject({ dailySpendTargetVnd: 150_000, profile: { fullName: 'Tên mới' } }));
  });

  it('shows the setup page again after signing out of a server account', async () => {
    save();
    const { runtime, signIn } = makeRuntime(makeClient());
    await render(app(runtime, null));
    expect(await screen.findByTestId('needs-setup')).toHaveTextContent('false');
    await fireEvent.press(screen.getByTestId('sign-out'));
    expect(await screen.findByTestId('sign-in-gate')).toBeVisible();
    await act(async () => signIn());
    expect(await screen.findByTestId('needs-setup')).toHaveTextContent('true');
    expect(session().profile.fullName).toBe(DEFAULT_STUDENT_PROFILE.fullName);
  });

  it('remembers a sign-out made on Thống kê as well', async () => {
    save();
    const client = makeClient({
      getHabitSuggestion: jest.fn(async () => ({ suggestion: null })),
      listPendingCaptures: jest.fn(async () => ({ items: [], total_count: 0, total_amount: 0 })),
    } as unknown as Partial<CarentaApiClient>);
    const { runtime, signOut, signIn } = makeRuntime(client);
    await render(app(runtime, <PlannerProvider><StatsScreen /></PlannerProvider>));
    await fireEvent.press(await screen.findByRole('button', { name: 'Đăng xuất' }));
    expect(await screen.findByTestId('sign-in-gate')).toBeVisible();
    expect(signOut).toHaveBeenCalledTimes(1);
    await act(async () => signIn());
    expect(await screen.findByTestId('needs-setup')).toHaveTextContent('true');
  });

  it('stays in the app when the server session could not be cleared', async () => {
    save();
    const { runtime, signOut } = makeRuntime(makeClient());
    signOut.mockRejectedValueOnce(new ApiError({ code: 'STORAGE_CLEAR_FAILED', message: 'locked', retryable: true }));
    await render(app(runtime, null));
    await fireEvent.press(await screen.findByTestId('sign-out'));
    await waitFor(() => expect(signOut).toHaveBeenCalled());
    await waitFor(() => expect(session().signedIn).toBe(true));
    expect(screen.getByTestId('needs-setup')).toHaveTextContent('false');
  });
});

describe('setup page with a server budget', () => {
  const onComplete = jest.fn(async () => {});
  const setup = (profile: typeof DEFAULT_STUDENT_PROFILE | null) => <WelcomeSetupScreen profile={profile} onComplete={onComplete} today={TODAY} />;
  beforeEach(() => onComplete.mockClear());

  it('adds the goal without replacing a balance the server already has', async () => {
    save();
    const client = makeClient();
    await render(app(makeRuntime(client).runtime, setup(null)));
    await waitFor(() => expect(screen.queryByTestId('setup-fixed')).toBeNull());
    await fireEvent.press(screen.getByTestId('setup-submit'));
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    expect(client.setActiveGoal).toHaveBeenCalledTimes(1);
    expect(client.configureBudget).not.toHaveBeenCalled();
  });

  it('lets a returning student in while offline and leaves the server budget alone', async () => {
    save();
    const client = makeClient();
    jest.mocked(client.getBudgetSummary).mockRejectedValue(offline());
    await render(app(makeRuntime(client).runtime, setup(DEFAULT_STUDENT_PROFILE)));
    await waitFor(() => expect(client.getBudgetSummary).toHaveBeenCalled());
    await waitFor(async () => {
      await fireEvent.press(screen.getByTestId('setup-submit'));
      expect(onComplete).toHaveBeenCalledTimes(1);
    });
    expect(client.setActiveGoal).not.toHaveBeenCalled();
    expect(client.configureBudget).not.toHaveBeenCalled();
  });
});

describe('the assistant with a server', () => {
  const goal: GoalResponse = {
    id: 'g1', title: 'Mua laptop', target_amount: 2_000_000, deadline: '2027-01-21', allocated_amount: 500_000, remaining_target: 1_500_000,
    saving_days: 30, suggested_daily_saving: 50_000, status: 'on_track', is_completed: false, created_at: `${TODAY}T00:00:00.000Z`,
  };
  const openChat = async (overrides: object) => {
    save({ habits: [habit()], plans: [plan({ endDate: '2026-12-30', postedDates: [TODAY] })] });
    const client = makeClient({
      getActiveGoal: jest.fn(async () => ({ data: goal, fromCache: false as const, ledgerRevision: 1 })),
      getBudgetSummary: jest.fn(async () => ({
        data: summary({ savings_allocated: 500_000, protected: 500_000, safe_to_spend: 2_500_000 }), fromCache: false as const, ledgerRevision: 1,
      })),
      listSavingsMovements: jest.fn(async () => []),
      closeChat: jest.fn(async () => {}),
      ...overrides,
    } as unknown as Partial<CarentaApiClient>);
    await render(app(makeRuntime(client).runtime, <PlannerProvider><AiChatboxScreen /></PlannerProvider>));
    await waitFor(() => expect(client.getActiveGoal).toHaveBeenCalled());
  };
  const say = async (text: string) => {
    await fireEvent.changeText(await screen.findByTestId('ai-chat-input'), text);
    await fireEvent.press(screen.getByTestId('ai-chat-send-button'));
  };

  it('repeats a withdrawal with the same key after a lost answer, so the money leaves once', async () => {
    const withdrawFromGoal = jest.fn(async (_payload: { idempotency_key: string }) => ({ ...goal, allocated_amount: 300_000 }));
    withdrawFromGoal.mockRejectedValueOnce(offline());
    await openChat({ withdrawFromGoal });
    await say('rút 200k tiết kiệm để đóng học phí');
    await fireEvent.press(await screen.findByTestId('action-confirm'));
    expect(await screen.findByText('Mất mạng.')).toBeVisible();
    await fireEvent.press(screen.getByTestId('action-confirm'));
    expect(await screen.findByText('Đã rút, lý do được lưu trong lịch sử')).toBeVisible();
    expect(withdrawFromGoal).toHaveBeenCalledTimes(2);
    const [first, second] = withdrawFromGoal.mock.calls.map(([payload]) => payload);
    expect(first).toEqual({ amount: 200_000, reason: 'Đóng học phí', idempotency_key: expect.any(String) });
    expect(second).toEqual(first);
  });

  it('sends habits and plans with the question, for the server to hand out after consent', async () => {
    const sendChatMessage = jest.fn(async () => ({
      conversation_id: 'c1', granted_scopes: [], status: 'answer' as const, text: 'Đây nhé.', consent: null, category_breakdown: [], actions: [],
    }));
    await openChat({ sendChatMessage });
    await say('Mình có nên bớt khoản nào không?');
    await screen.findByText('Đây nhé.');
    expect(sendChatMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        device: {
          fixed_items: [],
          auto_save: null,
          habits: [{ title: 'Gửi xe', amount: 2_000, weekdays: [...ALL], part_of_day: 'morning' }],
          plans: [{ title: 'Đi xe bus', kind: 'expense', amount: 6_000, start_date: TODAY, end_date: '2026-12-30', weekdays: [...ALL] }],
          daily_limit: 300_000, today_limit: 300_000,
        },
      }),
      expect.anything()
    );
  });

  it('does not ask to save again after a deposit the server already knows', async () => {
    const listSavingsMovements = jest.fn(async () => [
      { id: 'm1', kind: 'deposit', amount: 60_000, reason: null, balance_after: 500_000, goal_title: 'Mua laptop', date: TODAY, created_at: `${TODAY}T02:00:00.000Z` },
    ]);
    await openChat({ listSavingsMovements, sendChatMessage: jest.fn(async () => { throw offline(); }) });
    await waitFor(() => expect(listSavingsMovements).toHaveBeenCalled());
    await say('Lập kế hoạch giúp mình');
    expect(await screen.findByText(/Nhịp chi tiêu 10 ngày tới/)).toBeVisible();
    expect(screen.queryByText(/Hôm nay cất/)).toBeNull();
  });

  it('still makes a plan when Gemini does not answer', async () => {
    const sendChatMessage = jest.fn(async () => {
      throw offline();
    });
    await openChat({ sendChatMessage });
    await say('Lập kế hoạch giúp mình');
    expect(await screen.findByText(/Hôm nay cất 50\.000 ₫ vào heo/)).toBeVisible();
    expect(sendChatMessage).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Mất mạng.')).toBeNull();
  });
});

describe('actions proposed by Gemini', () => {
  const chat = async (actions: ChatAction[]) => {
    save({ habits: [habit()] });
    const client = makeClient({
      sendChatMessage: jest.fn(async () => ({
        conversation_id: 'c1', granted_scopes: [], status: 'answer' as const, text: 'Đây nhé.', consent: null,
        category_breakdown: [], actions,
      })),
      closeChat: jest.fn(async () => {}),
    } as unknown as Partial<CarentaApiClient>);
    await render(app(makeRuntime(client).runtime, <PlannerProvider><AiChatboxScreen /></PlannerProvider>));
    await fireEvent.changeText(await screen.findByTestId('ai-chat-input'), 'Bạn giúp mình việc này được không?');
    await fireEvent.press(screen.getByTestId('ai-chat-send-button'));
    await screen.findByText('Đây nhé.');
  };

  it('opens a screen at once, like a command read on the phone', async () => {
    await chat([{ type: 'navigate', route: '/transport', destination: 'Bến Thành' }]);
    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/transport', params: { destination: 'Bến Thành' } });
  });

  it('records by voice over the chat instead of leaving it', async () => {
    save();
    function VoiceState() {
      return <Text testID="voice-open">{String(useVoiceCapture().isVoiceCaptureOpen)}</Text>;
    }
    await render(
      app(makeRuntime(makeClient()).runtime, (
        <PlannerProvider><VoiceCaptureProvider><VoiceState /><AiChatboxScreen onBack={jest.fn()} /></VoiceCaptureProvider></PlannerProvider>
      ))
    );
    expect(await screen.findByTestId('ai-chat-header')).toHaveTextContent(/Trợ lý AI.*Gemini/);
    await fireEvent.changeText(screen.getByTestId('ai-chat-input'), 'mở ghi âm');
    await fireEvent.press(screen.getByTestId('ai-chat-send-button'));
    await waitFor(() => expect(screen.getByTestId('voice-open')).toHaveTextContent('true'));
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('sends a message once when Android reports the Enter key twice', async () => {
    await chat([]);
    const input = screen.getByTestId('ai-chat-input');
    await fireEvent.changeText(input, 'ăn phở 45k');
    const { onSubmitEditing } = input.props;
    await act(async () => {
      onSubmitEditing();
      onSubmitEditing();
    });
    expect(screen.getAllByText('ăn phở 45k')).toHaveLength(1);
    expect(screen.getAllByTestId('action-card-record')).toHaveLength(1);
  });

  it('waits for confirmation before changing a habit', async () => {
    await chat([{ type: 'update_habit', title: 'gửi xe', amount: 3_000 }]);
    expect(mockPush).not.toHaveBeenCalled();
    expect(planner().habits[0].amountVnd).toBe(2_000);
    await fireEvent.press(screen.getByTestId('action-confirm'));
    await waitFor(() => expect(planner().habits[0]).toMatchObject({ amountVnd: 3_000, weekdays: ALL, partOfDay: 'morning' }));
  });
});
