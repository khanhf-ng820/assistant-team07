import { fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import { Text } from 'react-native';
import SavingsScreen from '../app/(tabs)/savings';
import MenuScreen from '../app/(tabs)/index';
import TabsLayout from '../app/(tabs)/_layout';
import RootLayout from '../app/_layout';
import AiChatRoute from '../app/ai-chat';
import ProfileRoute from '../app/profile';
import type { SavingsMovementResponse } from '../src/api/contracts';
import { VoiceCaptureModal } from '../src/components/voice/VoiceCaptureModal';
import { LedgerProvider, type LocalLedgerSnapshot, useLedger } from '../src/context/LedgerContext';
import { useVoiceCapture, VoiceCaptureProvider } from '../src/context/VoiceCaptureContext';
import { EMPTY_PLANNER_DATA, type Habit, type PlannerData } from '../src/planner/types';
import { DEFAULT_STUDENT_PROFILE } from '../src/profile/studentProfile';
import * as goalModule from '../src/savings/goal';
import type { SessionDocument } from '../src/session/documents';
import type { Transaction } from '../src/types/transaction';
import type { VoiceRecorderAdapter } from '../src/voice/voiceRecorderAdapter';

const mockDocuments = new Map<string, unknown>();
jest.mock('../src/storage/jsonStore', () => ({
  deviceJsonStore: {
    read: async (name: string) => mockDocuments.get(name) ?? null,
    write: async (name: string, value: unknown) => {
      mockDocuments.set(name, value);
    },
  },
}));

const TODAY = '2026-12-22'; // Ten days left in the month, today included.
const NOW = `${TODAY}T03:00:00.000Z`;
const habit: Habit = {
  id: 'h1', title: 'Trà sữa', categoryId: 'food', amountVnd: 35_000, weekdays: [1, 3], partOfDay: null, source: 'user',
  status: 'active', updatedAt: '2026-12-01T00:00:00.000Z',
};
const spent = (id: string, note: string, amount: number, date = TODAY): Transaction => ({
  id, note, amount, date, categoryId: 'food', time: '09:00', createdAt: `${date}T02:00:00.000Z`,
});

/** 2,000,000 in cash and 500,000 in savings: 1,500,000 to spend, 150,000 a day. */
function signIn(options: { transactions?: Transaction[]; habits?: Habit[]; session?: Partial<SessionDocument> } = {}) {
  const transactions = options.transactions ?? [];
  mockDocuments.set('session-local', {
    version: 1, profile: DEFAULT_STUDENT_PROFILE, signedIn: true, dailySpendTargetVnd: null, ...options.session,
  });
  mockDocuments.set('ledger-local', {
    version: 1, transactions, balanceBeforeRecordedExpenses: 2_000_000,
    activeGoal: {
      id: 'g1', title: 'Mua laptop', target_amount: 2_000_000, deadline: '2027-01-21', allocated_amount: 500_000,
      remaining_target: 1_500_000, saving_days: 30, suggested_daily_saving: 50_000, status: 'on_track', is_completed: false,
      created_at: '2026-12-01T00:00:00.000Z',
    },
    unpaidCommitments: 0, savingsReserved: 0, onboardingProfile: null,
  });
  mockDocuments.set('planner-local', { ...EMPTY_PLANNER_DATA, lastAnalyzedAt: NOW, habits: options.habits ?? [habit] });
}
const ledger = () => mockDocuments.get('ledger-local') as LocalLedgerSnapshot;
const session = () => mockDocuments.get('session-local') as SessionDocument;
const planner = () => mockDocuments.get('planner-local') as PlannerData;
const movements = (): readonly SavingsMovementResponse[] => ledger().savingsMovements ?? [];

function Probe() {
  const { dailyBudgetLimit, getDailyLimit, safeToSpend, budgetSummary } = useLedger();
  return (
    <Text testID="limits">
      {[dailyBudgetLimit, getDailyLimit('2026-12-23'), safeToSpend, budgetSummary?.subsequent_daily_budget].join(' ')}
    </Text>
  );
}
const limits = () => String(screen.getByTestId('limits', { includeHiddenElements: true }).props.children).split(' ').map(Number);

const routes = {
  _layout: RootLayout, '(tabs)/_layout': TabsLayout, '(tabs)/index': MenuScreen, '(tabs)/savings': SavingsScreen,
  '(tabs)/stats': Probe, 'ai-chat': AiChatRoute, profile: ProfileRoute, probe: Probe,
};
const open = (initialUrl: string) => renderRouter(routes, { initialUrl });
async function say(text: string) {
  await fireEvent.changeText(await screen.findByTestId('ai-chat-input'), text);
  await fireEvent.press(screen.getByTestId('ai-chat-send-button'));
}

beforeEach(() => {
  mockDocuments.clear();
  // Only the date is fixed; timers and promises run as usual.
  jest.useFakeTimers({
    now: new Date(NOW),
    doNotFake: [
      'cancelAnimationFrame', 'cancelIdleCallback', 'clearImmediate', 'clearInterval', 'clearTimeout', 'hrtime', 'nextTick',
      'performance', 'queueMicrotask', 'requestAnimationFrame', 'requestIdleCallback', 'setImmediate', 'setInterval', 'setTimeout',
    ],
  });
  jest.spyOn(goalModule, 'todayInVietnam').mockReturnValue(TODAY);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('savings through the assistant', () => {
  it('takes money out only after the student gives a reason, and keeps it in the history', async () => {
    signIn();
    await open('/ai-chat');
    await say('rút 200k tiền tiết kiệm');
    const card = await screen.findByTestId('action-card-withdraw_savings');
    expect(within(card).getByText('500.000 ₫ → 300.000 ₫')).toBeVisible();
    expect(screen.getByTestId('action-confirm')).toBeDisabled();
    await fireEvent.changeText(screen.getByTestId('action-reason'), '  a ');
    expect(screen.getByTestId('action-confirm')).toBeDisabled();

    await fireEvent.press(screen.getByText('Đóng học phí'));
    await fireEvent.press(screen.getByTestId('action-confirm'));
    expect(await screen.findByText('Đã rút, lý do được lưu trong lịch sử')).toBeVisible();
    await waitFor(() => expect(ledger().activeGoal?.allocated_amount).toBe(300_000));
    expect(movements()).toEqual([
      expect.objectContaining({ kind: 'withdrawal', amount: 200_000, reason: 'Đóng học phí', balance_after: 300_000, date: TODAY }),
    ]);
  });

  it('uses the reason that was already said and refuses more than there is', async () => {
    signIn();
    await open('/ai-chat');
    await say('rút 100k tiết kiệm để khám bệnh');
    expect((await screen.findByTestId('action-reason')).props.value).toBe('Khám bệnh');
    await fireEvent.press(screen.getByTestId('action-confirm'));
    await waitFor(() => expect(movements()[0]?.reason).toBe('Khám bệnh'));

    await say('rút 5 triệu tiết kiệm vì muốn mua điện thoại');
    expect(await screen.findByText('Trong heo chỉ còn 400.000 ₫.')).toBeVisible();
    expect(screen.queryByTestId('action-confirm')).toBeNull();
  });

  it('carries out every step of one request in order, each on the result of the last', async () => {
    signIn();
    await open('/ai-chat');
    await say('thêm 50k vào heo rồi thêm 30k vào heo, hôm nay chỉ tiêu 100k');
    expect(await screen.findByText('Mình sẽ làm 3 bước. Bạn xem lại rồi xác nhận nhé.')).toBeVisible();
    expect(ledger().activeGoal?.allocated_amount).toBe(500_000);

    await fireEvent.press(screen.getByTestId('action-confirm-all'));
    await waitFor(() => expect(session().dayLimits).toEqual({ [TODAY]: 100_000 }));
    expect(ledger().activeGoal?.allocated_amount).toBe(580_000);
    expect(movements().map(({ amount }) => amount)).toEqual([30_000, 50_000]);
    expect(screen.queryByTestId('action-confirm-all')).toBeNull();
  });

  it('skips a withdrawal without a reason when confirming everything', async () => {
    signIn();
    await open('/ai-chat');
    await say('rút 100k tiết kiệm rồi mỗi ngày chỉ được chi 90k');
    await fireEvent.press(await screen.findByTestId('action-confirm-all'));
    await waitFor(() => expect(session().dailySpendTargetVnd).toBe(90_000));
    expect(ledger().activeGoal?.allocated_amount).toBe(500_000);
    expect(screen.getByTestId('action-reason')).toBeVisible();
  });
});

describe('the limit of one day', () => {
  it('changes today, leaves the usual limit, and recalculates the other days', async () => {
    signIn({ transactions: [spent('t1', 'Phở', 50_000)], session: { dayLimits: { [TODAY]: 330_000 } } });
    await open('/probe');
    await screen.findByTestId('limits');
    // 1,450,000 left: 280,000 is still for today, so nine days share 1,170,000.
    await waitFor(() => expect(limits()).toEqual([330_000, 150_000, 1_450_000, 130_000]));
  });

  it('is set and removed by chat', async () => {
    signIn();
    await open('/ai-chat');
    await say('hôm nay cho mình tiêu 330k');
    const card = await screen.findByTestId('action-card-set_day_limit');
    expect(within(card).getByText('150.000 ₫ → 330.000 ₫')).toBeVisible();
    expect(within(card).getByText('Còn 130.000 ₫ mỗi ngày đến hết tháng')).toBeVisible();
    await fireEvent.press(screen.getByTestId('action-confirm'));
    await waitFor(() => expect(session().dayLimits).toEqual({ [TODAY]: 330_000 }));
    expect(session().dailySpendTargetVnd).toBeNull();

    await say('bỏ hạn mức hôm nay');
    await fireEvent.press(await screen.findByTestId('action-confirm'));
    await waitFor(() => expect(session().dayLimits).toEqual({}));
  });
});

describe('plans and other changes', () => {
  it('works out a plan from the ledger and applies the step that was agreed', async () => {
    signIn();
    await open('/ai-chat');
    await say('Lập kế hoạch giúp mình');
    expect(await screen.findByText(/Hôm nay cất 50\.000 ₫ vào heo/)).toBeVisible();
    expect(screen.getByText(/Chi tối đa 100\.000 ₫ mỗi ngày/)).toBeVisible();
    await fireEvent.press(within(screen.getByTestId('action-card-save_money')).getByTestId('action-confirm'));
    await waitFor(() => expect(ledger().activeGoal?.allocated_amount).toBe(550_000));
    expect(session().dailySpendTargetVnd).toBeNull();
  });

  it('changes a habit and deletes a wrong entry without leaving the chat', async () => {
    signIn({ transactions: [spent('t1', 'Phở', 50_000)] });
    await open('/ai-chat');
    await say('giảm trà sữa xuống 25k');
    await fireEvent.press(await screen.findByTestId('action-confirm'));
    await waitFor(() => expect(planner().habits[0].amountVnd).toBe(25_000));
    await say('xóa khoản phở');
    await fireEvent.press(await screen.findByTestId('action-confirm'));
    await waitFor(() => expect(ledger().transactions).toEqual([]));
    expect(screen.getByTestId('ai-chat-screen')).toBeVisible();
  });
});

describe('assistant bubble', () => {
  it('opens the chat, is not shown over it, and hides by chat or in settings', async () => {
    signIn();
    await open('/profile');
    await fireEvent.press(await screen.findByTestId('assistant-bubble'));
    expect(await screen.findByTestId('ai-chat-screen')).toBeVisible();
    expect(screen.queryByTestId('assistant-bubble')).toBeNull();

    await say('ẩn bong bóng');
    expect(session().assistantBubble?.visible).not.toBe(false);
    await fireEvent.press(await screen.findByTestId('action-confirm'));
    await waitFor(() => expect(session().assistantBubble?.visible).toBe(false));
    await fireEvent.press(screen.getByTestId('ai-chat-back-button'));
    const toggle = await screen.findByTestId('profile-assistant-bubble');
    expect(toggle.props.value).toBe(false);
    expect(screen.queryByTestId('assistant-bubble')).toBeNull();
    await fireEvent(toggle, 'valueChange', true);
    expect(await screen.findByTestId('assistant-bubble')).toBeTruthy();
  });

  it('says so when speaking needs a server', async () => {
    signIn();
    await open('/profile');
    await fireEvent(await screen.findByTestId('assistant-bubble'), 'longPress');
    expect(await screen.findByText(/Nói với trợ lý cần kết nối máy chủ/)).toBeVisible();
  });

  it('sends what was said to the bubble once the chat is open', async () => {
    signIn();
    await open('/ai-chat?say=th%C3%AAm%2050k%20v%C3%A0o%20heo');
    expect(await screen.findByTestId('action-card-save_money')).toBeVisible();
    expect(screen.getAllByText('thêm 50k vào heo')).toHaveLength(1);
  });
});

describe('speaking to the assistant', () => {
  const adapter: VoiceRecorderAdapter = {
    getPermission: async () => ({ granted: true, canAskAgain: true, status: 'granted' }),
    requestPermission: async () => ({ granted: true, canAskAgain: true, status: 'granted' }),
    start: async () => {}, cancel: async () => {}, deleteTempFile: () => {}, readAudioBase64: async () => 'UklGRg==',
    stop: async () => ({ uri: 'file:///tmp/v.m4a', durationMillis: 2_000, mimeType: 'audio/m4a' }),
    status: { isRecording: true, durationMillis: 2_000, meteringDb: -25 },
  };
  async function speak(recognized: string | null, asCommand: boolean) {
    const heard = jest.fn();
    function VoiceButton() {
      const { openVoiceCommand, openVoiceCapture } = useVoiceCapture();
      return (
        <>
          <Text testID="speak" onPress={() => (asCommand ? openVoiceCommand(heard) : openVoiceCapture())}>speak</Text>
          <VoiceCaptureModal
            adapter={adapter}
            parseVoiceCapture={async () => ({
              amount: 200_000, currency: 'VND', category: 'other', merchant: null, description: 'Rút tiết kiệm', occurred_on: TODAY,
              timestamp: null, uncertain_fields: [], has_low_confidence: false, recognized_text: recognized,
            })}
          />
        </>
      );
    }
    const VoiceProbe = () => (
      <LedgerProvider initialTransactions={[]}>
        <VoiceCaptureProvider>
          <VoiceButton />
        </VoiceCaptureProvider>
      </LedgerProvider>
    );
    await renderRouter({ probe: VoiceProbe }, { initialUrl: '/probe' });
    await fireEvent.press(await screen.findByTestId('speak'));
    await fireEvent.press(await screen.findByTestId('voice-stop-button'));
    return heard;
  }

  it('hands the words to the assistant instead of recording an entry', async () => {
    const heard = await speak('rút 200 nghìn tiết kiệm', true);
    await waitFor(() => expect(heard).toHaveBeenCalledWith('rút 200 nghìn tiết kiệm'), { timeout: 3_000 });
    expect(heard).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('voice-draft-confirm-button')).toBeNull();
  });

  it('asks to repeat when nothing was understood', async () => {
    const heard = await speak(null, true);
    expect((await screen.findAllByText(/Mình chưa nghe rõ/, {}, { timeout: 3_000 })).length).toBeGreaterThan(0);
    expect(heard).not.toHaveBeenCalled();
  });
});

describe('savings screen', () => {
  it('shows what to save per day and month, and withdraws with a reason', async () => {
    signIn();
    await open('/savings');
    expect(await screen.findByTestId('savings-plan-daily')).toHaveTextContent('50.000 ₫');
    expect(screen.getByTestId('savings-plan-monthly')).toHaveTextContent('1.500.000 ₫');
    expect(screen.getByText('Cất 50.000 ₫ vào heo')).toBeVisible();
    expect(screen.getByText('Chưa có lần nạp hoặc rút nào.')).toBeVisible();

    await fireEvent.press(screen.getByTestId('withdraw-savings-button'));
    await fireEvent.changeText(screen.getByTestId('withdraw-amount'), '200000');
    expect(screen.getByTestId('withdraw-effect')).toHaveTextContent('50.000 ₫ → 56.667 ₫', { exact: false });
    expect(screen.getByTestId('withdraw-confirm')).toBeDisabled();
    await fireEvent.changeText(screen.getByTestId('withdraw-reason'), 'Sửa laptop');
    await fireEvent.press(screen.getByTestId('withdraw-confirm'));
    expect(await screen.findByText('Rút: Sửa laptop')).toBeVisible();
    expect(screen.queryByTestId('withdraw-savings-modal')).toBeNull();
    expect(ledger().activeGoal?.allocated_amount).toBe(300_000);
  });
});

describe('solutions on Menu', () => {
  it('gives a solution for the numbers and applies it after confirmation', async () => {
    signIn({ transactions: [spent('t1', 'Lẩu', 400_000)] });
    await open('/');
    const card = await screen.findByTestId('solution-overspent');
    expect(screen.getByTestId('solution-source')).toHaveTextContent('Tính từ sổ chi của bạn');
    // 1,100,000 for the nine days that are left.
    expect(within(card).getByText(/Từ mai chi tối đa 122\.000 ₫ mỗi ngày/)).toBeVisible();
    await fireEvent.press(within(card).getByTestId('solution-apply-overspent'));
    expect(session().dailySpendTargetVnd).toBeNull();
    await fireEvent.press(within(card).getByTestId('action-confirm'));
    await waitFor(() => expect(session().dailySpendTargetVnd).toBe(122_000));
  });
});
