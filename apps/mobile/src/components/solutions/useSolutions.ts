import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isApiError } from '../../api/errors';
import type { CoachingNudgeItem, SpendingReportResponse } from '../../api/contracts';
import { useOptionalAuth } from '../../auth/AuthContext';
import { type LedgerContextType, useOptionalLedger } from '../../context/LedgerContext';
import type { Solution } from '../../planner/solutions';
import type { AppActions } from '../../planner/useAppActions';

export const GEMINI_ENGINE = 'gemini_report_coach';
/** Several entries in a row lead to one request, because each one costs a Gemini call. */
const SETTLE_MS = 1_200;
const MAX_SHOWN = 3;

/** A coaching card of the server as a solution; the server already checked that the change fits the budget. */
export function toSolution(nudge: CoachingNudgeItem): Solution {
  const { action } = nudge;
  const steps = nudge.steps?.length ? nudge.steps : [nudge.advice];
  return {
    id: nudge.id,
    tone: nudge.severity,
    title: nudge.title,
    problem: nudge.message,
    steps: steps.filter((step) => step.trim()),
    actions: action
      ? [action.type === 'save_money'
          ? { type: 'save_money', amountVnd: action.amount }
          : { type: 'set_daily_limit', amountVnd: action.amount }]
      : [],
  };
}

/** The server knows nothing of a limit the student chose, so it is told; its own needs no telling. */
export function ownDailyLimit(ledger: Pick<LedgerContextType, 'dailyBudgetLimit' | 'calculatedDailyBudget'> | null): number | undefined {
  return !ledger || ledger.dailyBudgetLimit === ledger.calculatedDailyBudget ? undefined : ledger.dailyBudgetLimit;
}

export interface Solutions {
  readonly items: readonly Solution[];
  /** True when Gemini read the statistics; false when the phone worked the solutions out. */
  readonly isFromGemini: boolean;
  readonly isRefreshing: boolean;
  /** Why the last refresh did not bring new advice from Gemini. */
  readonly notice: string | null;
  /** When the student last asked for new solutions, or Gemini last answered (HH:mm). */
  readonly updatedAt: string | null;
  readonly refresh: () => void;
}

const GEMINI_SILENT = 'Gemini chưa có gợi ý mới, đang dùng gợi ý tính trên máy.';
const timeNow = () =>
  new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());

/**
 * Gives this week's statistics to Gemini and returns its solutions. Until it answers, without a
 * server, or when its quota is used up, the solutions come from the phone's own calculation, which
 * follows every change at once.
 */
export function useSolutions(appActions: AppActions | null, askGemini = true): Solutions {
  const auth = useOptionalAuth();
  const ledger = useOptionalLedger();
  const client = auth?.isApiConfigured && (auth.status === 'authenticated' || auth.status === 'local_dev') ? auth.apiClient : null;
  const today = appActions?.context.today;
  const history = ledger?.historyTransactions;
  const goal = ledger?.activeGoal;
  const dailyLimitVnd = ledger?.dailyBudgetLimit;
  const ownLimitVnd = ownDailyLimit(ledger);
  const isReady = Boolean(askGemini && client && ledger?.isBudgetAvailable && !ledger.isHydratingBudget && history?.length);
  // Everything the advice is about. Advice for other numbers than these is never shown.
  const key = useMemo(
    () =>
      [
        today, goal?.target_amount, goal?.allocated_amount, goal?.deadline, dailyLimitVnd, ledger?.remainingBalance, ledger?.payday,
        ...(history ?? []).map(({ id, amount, date, categoryId }) => `${id}:${amount}:${date}:${categoryId}`),
      ].join('|'),
    [dailyLimitVnd, goal, history, ledger?.payday, ledger?.remainingBalance, today]
  );
  const [entry, setEntry] = useState<{ readonly key: string; readonly report: SpendingReportResponse } | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  /** Only the newest request may change what is shown. */
  const requestRef = useRef(0);
  const isAsking = useRef(false);

  const ask = useCallback(
    async (isRefresh: boolean) => {
      if (!client || !today) return;
      const request = ++requestRef.current;
      try {
        const { data } = await client.getSpendingReport(
          { period: 'week', today, daily_limit: ownLimitVnd, ...(isRefresh ? { refresh: true } : {}) },
          { allowOfflineFallback: false }
        );
        if (request !== requestRef.current) return;
        setEntry({ key, report: data });
        const hasAdvice = data.engine === GEMINI_ENGINE && data.coaching_nudges.length > 0;
        setNotice(isRefresh && !hasAdvice ? GEMINI_SILENT : null);
        if (isRefresh || hasAdvice) setUpdatedAt(timeNow());
      } catch (error) {
        if (request !== requestRef.current) return;
        const reason = isApiError(error) ? error.userMessage : 'Không thể kết nối máy chủ.';
        setNotice(`Chưa hỏi được Gemini, đang dùng gợi ý tính trên máy. ${reason}`);
      }
    },
    [client, key, ownLimitVnd, today]
  );

  useEffect(() => {
    if (!isReady) return;
    const timer = setTimeout(() => void ask(false), SETTLE_MS);
    return () => {
      clearTimeout(timer);
      // An answer about the numbers of before must not replace the one that is asked for next.
      requestRef.current += 1;
    };
  }, [ask, isReady]);

  const analyze = appActions?.refresh;
  const refresh = useCallback(() => {
    if (isAsking.current || !analyze) return;
    isAsking.current = true;
    setIsRefreshing(true);
    const run = async () => {
      const analyzed = await analyze();
      if (isReady) await ask(true);
      else setUpdatedAt(timeNow());
      if (!analyzed.ok) setNotice(analyzed.error);
    };
    void run().finally(() => {
      isAsking.current = false;
      setIsRefreshing(false);
    });
  }, [analyze, ask, isReady]);

  const report = entry?.key === key ? entry.report : null;
  return useMemo(() => {
    const isFromGemini = report?.engine === GEMINI_ENGINE && report.coaching_nudges.length > 0;
    const items = isFromGemini ? report.coaching_nudges.map(toSolution) : (appActions?.solutions ?? []);
    return { items: items.slice(0, MAX_SHOWN), isFromGemini, isRefreshing, notice, updatedAt, refresh };
  }, [appActions?.solutions, isRefreshing, notice, refresh, report, updatedAt]);
}
