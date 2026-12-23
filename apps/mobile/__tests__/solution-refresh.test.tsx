import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { BudgetSummaryResponse, SpendingReportResponse, TransactionResponse } from '../src/api/contracts';
import { ApiError } from '../src/api/errors';
import { AuthProvider } from '../src/auth/AuthContext';
import ReportsScreen from '../app/reports';
import { SolutionPanel } from '../src/components/solutions/SolutionPanel';
import { LedgerProvider } from '../src/context/LedgerContext';
import { PlannerProvider } from '../src/planner/PlannerContext';
import type { AuthSnapshot, CarentaRuntime } from '../src/runtime/carentaRuntime';
import * as goalModule from '../src/savings/goal';

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn() }) }));
jest.mock('../src/planner/reminders', () => ({
  ...jest.requireActual<object>('../src/planner/reminders'),
  syncHabitReminders: jest.fn(async () => {}), cancelPlannerReminders: jest.fn(async () => {}),
}));

const TODAY = '2026-12-22';
const summary = {
  cash: 3_000_000, total_income: 3_000_000, total_expense: 0, unpaid_commitments: 0, savings_allocated: 0, savings_reserved: 0,
  protected: 0, safe_to_spend: 3_000_000, funding_shortfall: 0, days_remaining: 10, payday: 1, daily_budget: 300_000, spent_today: 0,
  remaining_today: 300_000, is_overspent_today: false, overspent_amount_today: 0, subsequent_daily_budget: 300_000,
  is_period_exhausted: false, engine: 'deterministic',
} satisfies BudgetSummaryResponse;
const lunch: TransactionResponse = {
  id: 't1', amount: 40_000, kind: 'expense', category: 'food', date: '2026-12-21', note: 'Cơm', idempotency_key: 'k1', created_at: '2026-12-21T05:00:00.000Z',
};
const report = (title: string | null): { data: SpendingReportResponse } => ({
  data: {
    period: 'week', start_date: TODAY, end_date: TODAY, total_expense: 1, total_income: 0, previous_total_expense: 0, bars: [], categories: [],
    engine: title ? 'gemini_report_coach' : 'deterministic_zero_llm_math',
    coaching_nudges: title ? [{ id: 'c1', title, message: 'm', advice: 'a', severity: 'info', suggested_daily_cut: 0 }] : [],
  } as SpendingReportResponse,
});

async function open(getSpendingReport: jest.Mock, content: React.ReactNode = <SolutionPanel />) {
  const runtime = {
    getSnapshot: () => snapshot, subscribe: () => () => {}, restore: async () => {},
    apiClient: {
      getSpendingReport,
      getBudgetSummary: async () => ({ data: summary, fromCache: false, ledgerRevision: 1 }),
      getActiveGoal: async () => {
        throw new ApiError({ code: 'NOT_FOUND', message: 'none', status: 404, retryable: false });
      },
      listTransactions: async () => ({ data: { items: [lunch], total: 1, total_income: 0, total_expense: 40_000 }, fromCache: false, ledgerRevision: 1 }),
    },
  } as unknown as CarentaRuntime;
  const snapshot = {
    isApiConfigured: true, status: 'authenticated', error: null, canRetryRestore: false,
    student: { id: 's1', email: 'sv@example.com', role: 'authenticated', authMode: 'supabase_jwt' },
  } as unknown as AuthSnapshot;
  const tree = (target: number | null) => (
    <AuthProvider runtime={runtime}>
      <LedgerProvider initialDate={TODAY} dailySpendTargetVnd={target}><PlannerProvider>{content}</PlannerProvider></LedgerProvider>
    </AuthProvider>
  );
  const view = await render(tree(null));
  return { view, changeLimit: (target: number) => view.rerender(tree(target)) };
}
beforeEach(() => jest.spyOn(goalModule, 'todayInVietnam').mockReturnValue(TODAY));
afterEach(() => jest.restoreAllMocks());

it('asks Gemini again on request and shows when it answered', async () => {
  const ask = jest.fn().mockResolvedValueOnce(report('Gợi ý cũ')).mockResolvedValue(report('Gợi ý mới'));
  await open(ask);
  expect(await screen.findByText('Gợi ý cũ', {}, { timeout: 4_000 })).toBeVisible();
  await fireEvent.press(screen.getByTestId('solution-refresh'));
  expect(await screen.findByText('Gợi ý mới')).toBeVisible();
  expect(ask).toHaveBeenLastCalledWith({ period: 'week', today: TODAY, daily_limit: undefined, refresh: true }, { allowOfflineFallback: false });
  expect(screen.getByTestId('solution-source')).toHaveTextContent(/Gemini.*lúc \d{2}:\d{2}/);
});

it('says when nothing new came, and why, while the phone keeps answering', async () => {
  const ask = jest.fn().mockResolvedValue(report(null));
  await open(ask);
  await fireEvent.press(await screen.findByTestId('solution-refresh'));
  expect(await screen.findByText('Gemini chưa có gợi ý mới, đang dùng gợi ý tính trên máy.')).toBeVisible();
  ask.mockRejectedValue(new ApiError({ code: 'NETWORK_UNAVAILABLE', message: 'offline', retryable: true, userMessage: 'Mất mạng.' }));
  await fireEvent.press(screen.getByTestId('solution-refresh'));
  expect(await screen.findByText(/Chưa hỏi được Gemini.*Mất mạng\./)).toBeVisible();
  expect(screen.getByTestId('solution-source')).toHaveTextContent(/Tính từ sổ chi của bạn/);
});

it('drops advice for an old limit, also when its answer comes late', async () => {
  let answerLate!: (value: unknown) => void;
  const ask = jest.fn()
    .mockImplementationOnce(() => new Promise((resolve) => { answerLate = resolve; }))
    .mockResolvedValue(report('Cho hạn mức mới'));
  const { changeLimit } = await open(ask);
  await waitFor(() => expect(ask).toHaveBeenCalledTimes(1), { timeout: 4_000 });
  await changeLimit(120_000);
  expect(await screen.findByText('Cho hạn mức mới', {}, { timeout: 4_000 })).toBeVisible();
  expect(ask).toHaveBeenLastCalledWith(expect.objectContaining({ daily_limit: 120_000 }), expect.anything());
  await act(async () => answerLate(report('Cho hạn mức cũ')));
  expect(screen.queryByText('Cho hạn mức cũ')).toBeNull();
  expect(screen.getByText('Cho hạn mức mới')).toBeVisible();
});

it('keeps the phone and Gemini apart when there is no server to ask', async () => {
  await render(
    <LedgerProvider initialDate={TODAY}><PlannerProvider><SolutionPanel /></PlannerProvider></LedgerProvider>
  );
  await fireEvent.press(screen.getByTestId('solution-refresh'));
  expect(await screen.findByText(/^Đã tính lại trên máy lúc \d{2}:\d{2}, không hỏi Gemini\.$/)).toBeVisible();
  expect(screen.getByTestId('solution-source')).toHaveTextContent('Tính từ sổ chi của bạn');
});

it('lets a late failure of an old request change nothing', async () => {
  let failLate!: (error: Error) => void;
  const ask = jest.fn()
    .mockImplementationOnce(() => new Promise((_, reject) => { failLate = reject; }))
    .mockResolvedValue(report('Gợi ý mới'));
  await open(ask);
  await waitFor(() => expect(ask).toHaveBeenCalledTimes(1), { timeout: 4_000 });
  // The refresh is about the same numbers, so only the order of the requests tells them apart.
  await fireEvent.press(screen.getByTestId('solution-refresh'));
  expect(await screen.findByText('Gợi ý mới')).toBeVisible();
  await act(async () => failLate(new Error('late')));
  expect(screen.queryByTestId('solution-notice')).toBeNull();
  expect(screen.getByText('Gợi ý mới')).toBeVisible();
});

it('asks nothing more after the screen was closed during a refresh', async () => {
  const ask = jest.fn().mockResolvedValue(report('Gợi ý cũ'));
  const { view } = await open(ask);
  await screen.findByText('Gợi ý cũ', {}, { timeout: 4_000 });
  const calls = ask.mock.calls.length;
  await act(async () => {
    void fireEvent.press(screen.getByTestId('solution-refresh'));
    void view.unmount();
  });
  expect(ask.mock.calls.length).toBe(calls);
});

it('refreshes the cards of the reports screen too, for the period that is shown', async () => {
  const ask = jest.fn().mockResolvedValueOnce(report('Thẻ cũ')).mockResolvedValue(report('Thẻ mới'));
  await open(ask, <ReportsScreen />);
  expect(await screen.findByText('Thẻ cũ')).toBeVisible();
  await fireEvent.press(screen.getByTestId('solution-refresh'));
  expect(await screen.findByText('Thẻ mới')).toBeVisible();
  expect(screen.queryByText('Thẻ cũ')).toBeNull();
  expect(ask).toHaveBeenLastCalledWith(expect.objectContaining({ period: 'week', refresh: true }), expect.anything());
});
