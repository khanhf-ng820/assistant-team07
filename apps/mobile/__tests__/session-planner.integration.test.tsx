import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { Text } from 'react-native';
import { INITIAL_TRANSACTIONS } from '../src/fixtures/initialLedger';
import MenuScreen from '../app/(tabs)/index';
import SavingsScreen from '../app/(tabs)/savings';
import StatsScreen from '../app/(tabs)/stats';
import TabsLayout from '../app/(tabs)/_layout';
import RootLayout from '../app/_layout';
import AiChatRoute from '../app/ai-chat';
import HabitsRoute from '../app/habits';
import { VoiceCaptureModal } from '../src/components/voice/VoiceCaptureModal';
import { useLedger } from '../src/context/LedgerContext';
import { usePlanner } from '../src/planner/PlannerContext';
import { EMPTY_PLANNER_DATA, type Habit, type PlannedEntry, type PlannerData } from '../src/planner/types';
import { DEFAULT_STUDENT_PROFILE } from '../src/profile/studentProfile';
import * as goalModule from '../src/savings/goal';
import { useSession } from './helpers/session';

const mockDocuments = new Map<string, unknown>();
let mockFailWrites: string | null = null;
let mockFailReads = false;
jest.mock('../src/storage/jsonStore', () => ({
  deviceJsonStore: {
    read: async (name: string) => {
      if (mockFailReads) throw new Error('unreadable');
      return mockDocuments.get(name) ?? null;
    },
    write: async (name: string, value: unknown) => {
      if (mockFailWrites && name.startsWith(mockFailWrites)) throw new Error('disk full');
      mockDocuments.set(name, value);
    },
  },
}));

const TODAY = '2026-12-22'; // Thứ ba
const ALL = [0, 1, 2, 3, 4, 5, 6] as const;
const habit = (extra: Partial<Habit> = {}): Habit => ({
  id: 'h1', title: 'Gửi xe', categoryId: 'transport', amountVnd: 2_000, weekdays: ALL, partOfDay: 'morning',
  source: 'user', status: 'active', updatedAt: '2026-12-01T00:00:00.000Z', ...extra,
});
const plan = (extra: Partial<PlannedEntry> = {}): PlannedEntry => ({
  id: 'p1', title: 'Đi xe bus', kind: 'expense', categoryId: 'transport', amountVnd: 6_000, startDate: '2026-12-20',
  endDate: '2026-12-24', weekdays: ALL, source: 'user', skippedDates: [], postedDates: [], ...extra,
});

function signIn(planner: Partial<PlannerData> = {}) {
  mockDocuments.set('session-local', { version: 1, profile: DEFAULT_STUDENT_PROFILE, signedIn: true, dailySpendTargetVnd: null });
  mockDocuments.set('ledger-local', {
    version: 1, transactions: INITIAL_TRANSACTIONS, balanceBeforeRecordedExpenses: 9_000_000, activeGoal: null,
    unpaidCommitments: 0, savingsReserved: 0, onboardingProfile: null,
  });
  mockDocuments.set('planner-local', { ...EMPTY_PLANNER_DATA, lastAnalyzedAt: new Date().toISOString(), ...planner });
}
const planner = () => mockDocuments.get('planner-local') as PlannerData;

function Probe() {
  const { historyTransactions: transactions } = useLedger();
  const { suggestions, plans, habits, postingError } = usePlanner();
  const { signOut, dailySpendTargetVnd } = useSession();
  return (
    <>
      <Text testID="rows">{transactions.map((row) => `${row.date} ${row.kind ?? 'expense'} ${row.note} ${row.amount}`).join('|')}</Text>
      <Text testID="suggestions">{suggestions.map((item) => `${item.habit.title} ${item.when}`).join('|')}</Text>
      <Text testID="counts">{`${plans.length} plans ${habits.length} habits`}</Text>
      <Text testID="posting-error">{postingError ?? 'none'}</Text>
      <Text testID="daily-target">{String(dailySpendTargetVnd)}</Text>
      <Text testID="sign-out" onPress={() => void signOut()}>out</Text>
    </>
  );
}

const routes = {
  _layout: RootLayout,
  '(tabs)/_layout': TabsLayout,
  '(tabs)/index': MenuScreen,
  '(tabs)/stats': StatsScreen,
  '(tabs)/savings': SavingsScreen,
  'ai-chat': AiChatRoute,
  habits: HabitsRoute,
  probe: Probe,
};
const rows = () => String(screen.getByTestId('rows').props.children);

beforeEach(() => {
  mockDocuments.clear();
  mockFailWrites = null;
  mockFailReads = false;
  jest.spyOn(goalModule, 'todayInVietnam').mockReturnValue(TODAY);
});
afterEach(() => jest.restoreAllMocks());

describe('first entry and sign-out', () => {
  it('opens on a filled-in profile, enters with one press, and returns there after signing out', async () => {
    await renderRouter(routes, { initialUrl: '/probe' });
    expect(await screen.findByTestId('welcome-setup-screen')).toBeVisible();
    for (const id of ['setup-name', 'setup-birth', 'setup-job', 'setup-school', 'setup-income', 'setup-goal-title', 'setup-goal-target']) {
      expect(screen.getByTestId(id).props.value).not.toBe('');
    }

    await fireEvent(screen.getByTestId('setup-name'), 'submitEditing');
    expect(await screen.findByTestId('rows')).toBeTruthy();
    expect(mockDocuments.get('session-local')).toMatchObject({ signedIn: true, profile: { fullName: DEFAULT_STUDENT_PROFILE.fullName } });

    await fireEvent.press(screen.getByTestId('sign-out'));
    expect(await screen.findByText('Chào mừng trở lại')).toBeVisible();
    expect(mockDocuments.get('session-local')).toMatchObject({ signedIn: false });
  });

  it('stays on the setup page and says why when a field is wrong', async () => {
    await renderRouter(routes, { initialUrl: '/probe' });
    await fireEvent.changeText(await screen.findByTestId('setup-name'), ' ');
    await fireEvent.press(screen.getByTestId('setup-submit'));
    expect(screen.getByTestId('welcome-setup-screen')).toBeVisible();
    expect(mockDocuments.has('session-local')).toBe(false);
  });

  it('never replaces unreadable data with an empty account', async () => {
    signIn();
    mockFailReads = true;
    await renderRouter(routes, { initialUrl: '/probe' });
    expect(await screen.findByText(/Không đọc được dữ liệu đã lưu/)).toBeVisible();
    expect(screen.queryByTestId('welcome-setup-screen')).toBeNull();
  });
});

describe('habit suggestions', () => {
  it('learns routines from history without being asked', async () => {
    await renderRouter(routes, { initialUrl: '/probe' });
    await fireEvent.press(await screen.findByTestId('setup-submit'));
    await waitFor(() => expect(screen.getByTestId('suggestions')).toHaveTextContent(/Gửi xe today/));
    expect(planner().habits.map(({ title }) => title)).toEqual(expect.arrayContaining(['Gửi xe', 'Cơm sườn', 'Đi chơi']));
  });

  it('records a confirmed suggestion once and removes its card', async () => {
    signIn({ habits: [habit()] });
    await renderRouter(routes, { initialUrl: '/' });
    const id = `h1:${TODAY}`;
    await fireEvent.press(await screen.findByTestId(`suggestion-confirm-${id}`));
    await waitFor(() => expect(screen.queryByTestId(`suggestion-${id}`)).toBeNull());
    expect(planner().resolvedSuggestions).toContain(id);
    const saved = (mockDocuments.get('ledger-local') as { transactions: { id: string; amount: number }[] }).transactions;
    expect(saved.filter((row) => row.id === `habit-${id}`)).toEqual([expect.objectContaining({ amount: 2_000 })]);
  });

  it('declines a suggestion without recording money', async () => {
    signIn({ habits: [habit()] });
    await renderRouter(routes, { initialUrl: '/' });
    const id = `h1:${TODAY}`;
    await fireEvent.press(await screen.findByTestId(`suggestion-dismiss-${id}`));
    await waitFor(() => expect(screen.queryByTestId(`suggestion-${id}`)).toBeNull());
    expect(JSON.stringify(mockDocuments.get('ledger-local'))).not.toContain(`habit-${id}`);
  });

  it('keeps the card when the decision could not be saved', async () => {
    signIn({ habits: [habit()] });
    mockFailWrites = 'planner-';
    await renderRouter(routes, { initialUrl: '/' });
    const id = `h1:${TODAY}`;
    await fireEvent.press(await screen.findByTestId(`suggestion-dismiss-${id}`));
    expect(await screen.findByTestId('storage-error-toast')).toBeTruthy();
    expect(screen.getByTestId(`suggestion-${id}`)).toBeTruthy();
  });
});

describe('planned entries', () => {
  it('writes the days that have come, once each, and leaves future days alone', async () => {
    signIn({ plans: [plan({ skippedDates: ['2026-12-21'] })] });
    const view = await renderRouter(routes, { initialUrl: '/probe' });
    await waitFor(() => expect(planner().plans[0].postedDates).toEqual(['2026-12-20', TODAY]));
    expect(rows().match(/Đi xe bus/g)).toHaveLength(2);
    expect(rows()).not.toContain('2026-12-23');
    await act(async () => view.unmount());

    await renderRouter(routes, { initialUrl: '/probe' });
    await screen.findByTestId('rows');
    expect(rows().match(/Đi xe bus/g)).toHaveLength(2);
  });

  it('reports a failed save instead of claiming the day was recorded', async () => {
    signIn({ plans: [plan()] });
    mockFailWrites = 'planner-';
    await renderRouter(routes, { initialUrl: '/probe' });
    await waitFor(() => expect(screen.getByTestId('posting-error')).not.toHaveTextContent('none'));
    expect(planner().plans[0].postedDates).toEqual([]);
    expect(rows().match(/Đi xe bus/g)).toHaveLength(1);
  });
});

describe('chat operates the app', () => {
  const say = async (text: string) => {
    await fireEvent.changeText(await screen.findByTestId('ai-chat-input'), text);
    await fireEvent.press(screen.getByTestId('ai-chat-send-button'));
  };

  it('schedules spending only after confirmation', async () => {
    signIn();
    await renderRouter(routes, { initialUrl: '/ai-chat' });
    await say('3 tuần tới mỗi ngày 6k đi xe bus');
    expect(await screen.findByTestId('action-card-add_plan')).toBeTruthy();
    expect(planner().plans).toHaveLength(0);
    await fireEvent.press(screen.getByTestId('action-confirm'));
    await waitFor(() => expect(planner().plans).toHaveLength(1));
    expect(planner().plans[0]).toMatchObject({ amountVnd: 6_000, source: 'chat' });
  });

  it('remembers a habit and changes the daily limit', async () => {
    signIn();
    await renderRouter(routes, { initialUrl: '/ai-chat' });
    await say('Sáng thứ 3 hay ăn cơm sườn 35k');
    await fireEvent.press(await screen.findByTestId('action-confirm'));
    await waitFor(() => expect(planner().habits).toHaveLength(1));
    expect(planner().habits[0]).toMatchObject({ amountVnd: 35_000, weekdays: [2], partOfDay: 'morning', source: 'chat' });

    await say('Đổi mức chi mỗi ngày thành 150k');
    await fireEvent.press(await screen.findByTestId('action-confirm'));
    await waitFor(() => expect(mockDocuments.get('session-local')).toMatchObject({ dailySpendTargetVnd: 150_000 }));
  });
});

describe('voice', () => {
  const adapter = {
    getPermission: async () => ({ granted: true, canAskAgain: true, status: 'granted' as const }),
    requestPermission: async () => ({ granted: true, canAskAgain: true, status: 'granted' as const }),
    start: async () => {},
    stop: async () => ({ uri: 'file:///tmp/a.m4a', durationMillis: 1500, mimeType: 'audio/m4a' }),
    cancel: async () => {},
    deleteTempFile: () => {},
    readAudioBase64: async () => 'AAAA',
    status: { isRecording: false, durationMillis: 0, meteringDb: -25 },
  };
  const speak = async (draft: { amount: number; recognized_text: string; description: string; kind?: 'expense' | 'income' }) => {
    signIn();
    function VoiceProbe() {
      return (
        <>
          <Probe />
          <VoiceCaptureModal
            visible onClose={jest.fn()} adapter={adapter}
            parseVoiceCapture={async () => ({
              currency: 'VND', category: 'other', merchant: null, occurred_on: TODAY, timestamp: null,
              uncertain_fields: [], has_low_confidence: false, ...draft,
            })}
          />
        </>
      );
    }
    await renderRouter({ ...routes, probe: VoiceProbe }, { initialUrl: '/probe' });
    await fireEvent.press(await screen.findByTestId('voice-stop-button'));
  };

  it('adds spoken income as money in', async () => {
    await speak({ amount: 500_000, recognized_text: 'Mẹ cho 500 nghìn', description: 'Mẹ cho', kind: 'income' });
    await fireEvent.press(await screen.findByTestId('voice-draft-confirm-button', {}, { timeout: 3000 }));
    await waitFor(() => expect(rows()).toContain(`${TODAY} income Mẹ cho 500000`));
  });

  it('turns a spoken schedule into a plan instead of one entry', async () => {
    await speak({ amount: 6_000, recognized_text: '3 tuần tới mỗi ngày 6k đi xe bus', description: 'Đi xe bus' });
    expect(await screen.findByTestId('voice-spoken-plan', {}, { timeout: 3000 })).toBeTruthy();
    await fireEvent.press(screen.getByTestId('action-confirm'));
    await waitFor(() => expect(planner().plans).toHaveLength(1));
    expect(planner().plans[0]).toMatchObject({ amountVnd: 6_000, source: 'voice' });
    expect(rows()).not.toContain('Đi xe bus');
  });
});
