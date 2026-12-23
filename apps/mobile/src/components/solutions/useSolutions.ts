import { useEffect, useMemo, useState } from 'react';
import type { CoachingNudgeItem, SpendingReportResponse } from '../../api/contracts';
import { useOptionalAuth } from '../../auth/AuthContext';
import { useOptionalLedger } from '../../context/LedgerContext';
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

export interface Solutions {
  readonly items: readonly Solution[];
  /** True when Gemini read the statistics; false when the phone worked the solutions out. */
  readonly isFromGemini: boolean;
}

/**
 * Gives this week's statistics to Gemini and returns its solutions. Until it answers, without a
 * server, or when its quota is used up, the solutions come from the phone's own calculation.
 */
export function useSolutions(appActions: AppActions | null, askGemini = true): Solutions {
  const auth = useOptionalAuth();
  const ledger = useOptionalLedger();
  const client = auth?.isApiConfigured && (auth.status === 'authenticated' || auth.status === 'local_dev') ? auth.apiClient : null;
  const today = appActions?.context.today;
  const history = ledger?.historyTransactions;
  const goal = ledger?.activeGoal;
  const isReady = Boolean(askGemini && client && ledger?.isBudgetAvailable && !ledger.isHydratingBudget && history?.length);
  const key = useMemo(
    () =>
      [
        today, goal?.target_amount, goal?.allocated_amount, goal?.deadline,
        ...(history ?? []).map(({ id, amount, date, categoryId }) => `${id}:${amount}:${date}:${categoryId}`),
      ].join('|'),
    [goal, history, today]
  );
  const [entry, setEntry] = useState<{ readonly key: string; readonly report: SpendingReportResponse } | null>(null);

  useEffect(() => {
    if (!client || !isReady || !today) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      client.getSpendingReport({ period: 'week', today }, { allowOfflineFallback: false }).then(
        ({ data }) => {
          if (!cancelled) setEntry({ key, report: data });
        },
        () => {
          // The phone's own solutions stay visible.
        }
      );
    }, SETTLE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [client, isReady, key, today]);

  const report = entry?.key === key ? entry.report : null;
  return useMemo(() => {
    const isFromGemini = report?.engine === GEMINI_ENGINE && report.coaching_nudges.length > 0;
    const items = isFromGemini ? report.coaching_nudges.map(toSolution) : (appActions?.solutions ?? []);
    return { items: items.slice(0, MAX_SHOWN), isFromGemini };
  }, [appActions?.solutions, report]);
}
