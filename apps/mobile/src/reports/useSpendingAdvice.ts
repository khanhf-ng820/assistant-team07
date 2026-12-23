import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReportPeriod, SpendingReportResponse } from '../api/contracts';
import { isApiError } from '../api/errors';
import { useOptionalAuth } from '../auth/AuthContext';
import { useOptionalLedger } from '../context/LedgerContext';
import type { WriteResult } from '../planner/types';
import { todayInVietnam } from '../savings/goal';

export const GEMINI_ENGINE = 'gemini_report_coach';
export const hasGeminiAdvice = (report: SpendingReportResponse | null): report is SpendingReportResponse =>
  report?.engine === GEMINI_ENGINE && report.coaching_nudges.length > 0;

export interface SpendingAdvice {
  /** The server's report for the numbers of this moment, or null while there is none. */
  readonly report: SpendingReportResponse | null;
  readonly isLoading: boolean;
  readonly isRefreshing: boolean;
  /** Why there is no new advice from Gemini, or that the phone answered alone. */
  readonly notice: string | null;
  /** When Gemini gave the advice in `report` (HH:mm). */
  readonly answeredAt: string | null;
  readonly refresh: () => void;
}

const ON_PHONE = 'đang dùng gợi ý tính trên máy.';
const timeNow = () =>
  new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());

interface Options {
  /** False when another part of the screen already asks. */
  readonly isEnabled?: boolean;
  /** Several entries in a row lead to one request, because each one costs a Gemini call. */
  readonly settleMs?: number;
  /** Looks at the ledger on the phone again; part of every refresh. */
  readonly analyze?: () => Promise<WriteResult>;
}

/** Asks the server for a report with advice, again after every change it is about, and on request. */
export function useSpendingAdvice(period: ReportPeriod, { isEnabled = true, settleMs = 0, analyze }: Options = {}): SpendingAdvice {
  const auth = useOptionalAuth();
  const ledger = useOptionalLedger();
  const client = auth?.isApiConfigured && (auth.status === 'authenticated' || auth.status === 'local_dev') ? auth.apiClient : null;
  const today = todayInVietnam();
  const isReady = Boolean(isEnabled && client && ledger?.isBudgetAvailable && !ledger.isHydratingBudget);
  // The server knows nothing of a limit the student chose, so it is told; its own needs no telling.
  const ownLimitVnd = !ledger || ledger.dailyBudgetLimit === ledger.calculatedDailyBudget ? undefined : ledger.dailyBudgetLimit;
  const goal = ledger?.activeGoal;
  const history = ledger?.historyTransactions;
  const entries = useMemo(
    () => (history ?? []).map((tx) => [tx.id, tx.kind, tx.amount, tx.date, tx.categoryId].join(':')).join('|'),
    [history]
  );
  // Everything the advice is about. Advice for other numbers than these is never shown.
  const key = [
    period, today, goal?.target_amount, goal?.allocated_amount, goal?.deadline, ledger?.dailyBudgetLimit, ledger?.remainingBalance,
    ledger?.payday, entries,
  ].join('|');

  const [answer, setAnswer] = useState<{ readonly key: string; readonly report: SpendingReportResponse; readonly at: string } | null>(null);
  const [message, setMessage] = useState<{ readonly key: string; readonly text: string } | null>(null);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const isMounted = useRef(true);
  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);
  /** Only the newest request of a mounted screen may change what is shown, also when it fails. */
  const newest = useRef(0);

  const ask = useCallback(
    async (isRefresh: boolean) => {
      if (!client) return;
      const request = ++newest.current;
      const isCurrent = () => isMounted.current && request === newest.current;
      try {
        const { data } = await client.getSpendingReport(
          { period, today, daily_limit: ownLimitVnd, ...(isRefresh ? { refresh: true } : {}) },
          { allowOfflineFallback: false }
        );
        if (!isCurrent()) return;
        setAnswer({ key, report: data, at: timeNow() });
        setFailedKey(null);
        setMessage(isRefresh && !hasGeminiAdvice(data) ? { key, text: `Gemini chưa có gợi ý mới, ${ON_PHONE}` } : null);
      } catch (error) {
        if (!isCurrent()) return;
        setFailedKey(key);
        const reason = isApiError(error) ? error.userMessage : 'Không thể kết nối máy chủ.';
        setMessage({ key, text: `Chưa hỏi được Gemini, ${ON_PHONE} ${reason}` });
      }
    },
    [client, key, ownLimitVnd, period, today]
  );

  useEffect(() => {
    if (!isReady) return;
    let isCancelled = false;
    const start = () => {
      if (!isCancelled) void ask(false);
    };
    const timer = settleMs > 0 ? setTimeout(start, settleMs) : null;
    if (timer === null) void Promise.resolve().then(start);
    return () => {
      isCancelled = true;
      if (timer !== null) clearTimeout(timer);
      // An answer about the numbers of before must not replace the one that is asked for next.
      newest.current += 1;
    };
  }, [ask, isReady, settleMs]);

  // Looking at the ledger takes a moment; what is asked afterwards is about the numbers of then.
  const latest = useRef({ ask, isReady, key });
  useEffect(() => {
    latest.current = { ask, isReady, key };
  }, [ask, isReady, key]);
  const isAsking = useRef(false);
  const refresh = useCallback(() => {
    if (isAsking.current) return;
    isAsking.current = true;
    setIsRefreshing(true);
    const run = async () => {
      let analysisError: string | null = null;
      try {
        const analyzed = await analyze?.();
        if (analyzed && !analyzed.ok) analysisError = analyzed.error;
      } catch {
        analysisError = 'Chưa xem lại được sổ chi trên máy. Vui lòng thử lại.';
      }
      if (!isMounted.current) return;
      if (latest.current.isReady) await latest.current.ask(true);
      else {
        // Without this the student could take the phone's own numbers for a fresh look by Gemini.
        const text = client
          ? `Chưa đọc được ngân sách nên chưa hỏi Gemini, ${ON_PHONE}`
          : `Đã tính lại trên máy lúc ${timeNow()}, không hỏi Gemini.`;
        setMessage({ key: latest.current.key, text });
      }
      if (analysisError && isMounted.current) setMessage({ key: latest.current.key, text: analysisError });
    };
    void run().finally(() => {
      isAsking.current = false;
      if (isMounted.current) setIsRefreshing(false);
    });
  }, [analyze, client]);

  const current = answer?.key === key ? answer : null;
  const report = current?.report ?? null;
  const answeredAt = current && hasGeminiAdvice(current.report) ? current.at : null;
  const notice = message?.key === key ? message.text : null;
  const isLoading = isReady && report === null && failedKey !== key;
  return useMemo(
    () => ({ report, isLoading, isRefreshing, notice, answeredAt, refresh }),
    [answeredAt, isLoading, isRefreshing, notice, refresh, report]
  );
}
