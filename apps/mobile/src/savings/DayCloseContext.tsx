import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useOptionalAuth } from '../auth/AuthContext';
import { computeDailyAllowance } from '../budget/allowance';
import { computeAllocatablePool, useLedger } from '../context/LedgerContext';
import { usePlanner } from '../planner/PlannerContext';
import type { WriteResult } from '../planner/types';
import { useOptionalSession } from '../session/SessionContext';
import { closeDay, type DayResult, EMPTY_DAY_CLOSE, nextDayToClose, recordClosedDay } from './dayClose';
import { addDays, vietnamDateOf } from './goal';
import { buildStreak, type Streak } from './streak';

export type ShortDayAnswer = 'save' | 'carry';

export interface DayCloseContextValue {
  /** null until the student was asked. */
  readonly autoSave: boolean | null;
  readonly setAutoSave: (enabled: boolean) => Promise<WriteResult>;
  /** True while earlier days are still being worked out. */
  readonly isClosing: boolean;
  readonly unseen: readonly DayResult[];
  readonly acknowledge: () => Promise<WriteResult>;
  readonly pending: readonly DayResult[];
  readonly answer: (day: DayResult, answer: ShortDayAnswer) => Promise<WriteResult>;
  /** Today's limit after each answer, so the student sees the price of both. */
  readonly limitAfter: (day: DayResult, answer: ShortDayAnswer) => number;
  /** Why yesterday could not be settled; nothing is lost, `retry` continues where it stopped. */
  readonly error: string | null;
  readonly retry: () => void;
  readonly streak: Streak;
}

const DayCloseContext = createContext<DayCloseContextValue | null>(null);
const SAVE_ERROR = 'Chưa lưu được trên máy. Vui lòng thử lại.';
const READ_ERROR = 'Chưa đọc lại được dữ liệu từ máy chủ. Vui lòng thử lại.';
const MISMATCH_ERROR = 'Số tiền trong heo chưa khớp với lịch sử nạp và rút.';
const failure = (error: string): WriteResult => ({ ok: false, error });

/** Settles every finished day once: how much it left over, and how much of that goes into the jar. */
export function DayCloseProvider({ children }: { children: React.ReactNode }) {
  const session = useOptionalSession();
  const isServerBudget = useOptionalAuth()?.isApiConfigured ?? false;
  const ledger = useLedger();
  const { today, isCaughtUp, plans, fixedItems } = usePlanner();
  const state = session?.dayClose ?? EMPTY_DAY_CLOSE;
  const update = session?.updateDayClose;
  const [error, setError] = useState<string | null>(null);
  const isRunning = useRef(false);
  const isMounted = useRef(true);
  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);

  const {
    activeGoal: goal, allocateToActiveGoal, availableBalance, historyTransactions, isBudgetAvailable, isBudgetReadOnly,
    isHydratingBudget, refreshBudgetAndGoal, refreshSavingsMovements, savingsHistoryError, savingsMovements, unpaidCommitments,
  } = ledger;
  const target = session?.dailySpendTargetVnd ?? null;
  const dayLimits = session?.dayLimits;
  // The goal and the history are read separately. After a lost answer one can be newer than the other,
  // and a day worked out from both would get a different amount under the same key.
  const newest = savingsMovements?.[0];
  const isOutOfStep = Boolean(isServerBudget && goal && newest && newest.balance_after !== goal.allocated_amount);
  const outOfStep = isOutOfStep ? `${newest?.id}:${goal?.allocated_amount}` : null;
  /** Reads both again. A failure stays visible, and only the newest attempt on this screen may change it. */
  const newestRead = useRef(0);
  const readAgain = useCallback(async () => {
    const attempt = ++newestRead.current;
    const isCurrent = () => isMounted.current && attempt === newestRead.current;
    try {
      const results = await Promise.all([refreshBudgetAndGoal(), refreshSavingsMovements()]);
      if (isCurrent()) setError(results.every(Boolean) ? null : READ_ERROR);
    } catch {
      if (isCurrent()) setError(READ_ERROR);
    }
  }, [refreshBudgetAndGoal, refreshSavingsMovements]);
  const askedFor = useRef<string | null>(null);
  /** The difference that was still there after reading again. */
  const [stuckOn, setStuckOn] = useState<string | null>(null);
  useEffect(() => {
    if (!outOfStep || askedFor.current === outOfStep) return;
    askedFor.current = outOfStep;
    void readAgain().then(() => {
      if (isMounted.current) setStuckOn(outOfStep);
    });
  }, [outOfStep, readAgain]);
  const shownError = error ?? (outOfStep !== null && stuckOn === outOfStep ? MISMATCH_ERROR : null);
  // Closing a day with half-read data would skip its saving for good, so it waits instead.
  const isReady =
    isBudgetAvailable && !isBudgetReadOnly && !isHydratingBudget && isCaughtUp && !isOutOfStep &&
    (goal ? savingsMovements !== null && savingsHistoryError === null : !(isServerBudget && state.autoSave));
  const nextDate = nextDayToClose(state, today);

  useEffect(() => {
    if (!update || isRunning.current || error || !isReady) return;
    // The first run starts from today; days before the feature existed are not judged.
    const isFirstRun = state.closedThrough === null;
    if (!isFirstRun && !nextDate) return;
    isRunning.current = true;
    const run = async () => {
      if (isFirstRun || !nextDate) {
        await update((current) => (current.closedThrough === null ? { ...current, closedThrough: addDays(today, -1) } : current));
        return;
      }
      const day = closeDay({
        date: nextDate, cashVnd: availableBalance, unpaidVnd: unpaidCommitments, transactions: historyTransactions,
        movements: savingsMovements ?? [], plans: [...plans, ...fixedItems], goal, ownLimitVnd: dayLimits?.[nextDate] ?? target,
      });
      if (state.autoSave && day.status === 'saved' && day.amountVnd > 0) {
        // One key per day: closing the same day twice never saves the money twice.
        const saved = await allocateToActiveGoal(day.amountVnd, today, `auto-${nextDate}`, nextDate);
        if (!saved.ok) throw new Error(saved.error);
      }
      if (!isMounted.current) return;
      await update((current) => (current.closedThrough === state.closedThrough ? recordClosedDay(current, day) : current));
      // The server's daily numbers were read on an earlier day.
      if (isServerBudget && !nextDayToClose({ ...state, closedThrough: nextDate }, today)) await refreshBudgetAndGoal();
    };
    run()
      .catch((cause: unknown) => {
        if (isMounted.current) setError(cause instanceof Error && cause.message ? cause.message : SAVE_ERROR);
      })
      .finally(() => {
        isRunning.current = false;
      });
  }, [
    allocateToActiveGoal, availableBalance, dayLimits, error, fixedItems, goal, historyTransactions, isReady, isServerBudget,
    nextDate, plans, refreshBudgetAndGoal, savingsMovements, state, target, today, unpaidCommitments, update,
  ]);

  const write = useCallback(
    async (change: Parameters<NonNullable<typeof update>>[0]): Promise<WriteResult> => {
      if (!update) return failure(SAVE_ERROR);
      try {
        await update(change);
        return { ok: true };
      } catch {
        return failure(SAVE_ERROR);
      }
    },
    [update]
  );

  const { budgetSummary, calculatedDailyBudget, remainingBalance, savingsAllocated, spentToday } = ledger;
  const daysLeft = Math.max(1, budgetSummary?.days_remaining ?? 1);
  const limitAfter = useCallback<DayCloseContextValue['limitAfter']>(
    (day, answer) => {
      const todayLimit = dayLimits?.[today] ?? target;
      if (todayLimit !== null) return answer === 'carry' ? todayLimit + day.amountVnd : todayLimit;
      return answer === 'carry'
        ? calculatedDailyBudget
        : computeDailyAllowance({ cash: remainingBalance, protectedFunds: day.amountVnd, spentToday, daysRemaining: daysLeft });
    },
    [calculatedDailyBudget, dayLimits, daysLeft, remainingBalance, spentToday, target, today]
  );

  const setDayLimit = session?.setDayLimit;
  const answer = useCallback<DayCloseContextValue['answer']>(
    async (day, choice) => {
      const settle = () => write((current) => ({ ...current, pending: current.pending.filter(({ date }) => date !== day.date) }));
      if (choice === 'save') {
        const amountVnd = Math.min(day.amountVnd, computeAllocatablePool(availableBalance, unpaidCommitments, savingsAllocated));
        if (amountVnd <= 0) return failure('Khoản dư của ngày này đã được chi mất rồi, không còn để đút heo.');
        const saved = await allocateToActiveGoal(amountVnd, today, `auto-${day.date}-rest`, day.date);
        return saved.ok ? settle() : failure(saved.error);
      }
      const nextLimit = limitAfter(day, 'carry');
      // Settled first: answering again after a failure must not add the money to the limit twice.
      const settled = await settle();
      if (!settled.ok || (dayLimits?.[today] ?? target) === null || !setDayLimit) return settled;
      try {
        await setDayLimit(today, nextLimit);
        return settled;
      } catch {
        return failure('Đã chuyển tiền sang hôm nay nhưng chưa đổi được định mức. Bạn đổi lại trong trợ lý nhé.');
      }
    },
    [
      allocateToActiveGoal, availableBalance, dayLimits, limitAfter, savingsAllocated, setDayLimit, target, today,
      unpaidCommitments, write,
    ]
  );

  const goalCreatedAt = goal?.created_at;
  const streak = useMemo(
    () => {
      // What was in the jar before the goal was set is not a day of the streak.
      const since = goalCreatedAt ? vietnamDateOf(new Date(goalCreatedAt)) : today;
      const own = (savingsMovements ?? []).filter(({ date }) => date >= since);
      return buildStreak(own, state.pending.map(({ date }) => date), today);
    },
    [goalCreatedAt, savingsMovements, state.pending, today]
  );
  const value = useMemo<DayCloseContextValue>(
    () => ({
      autoSave: state.autoSave,
      setAutoSave: (enabled) => write((current) => ({ ...current, autoSave: enabled })),
      isClosing: nextDate !== null || state.closedThrough === null,
      unseen: state.unseen,
      acknowledge: () => write((current) => ({ ...current, unseen: [] })),
      pending: state.pending,
      answer,
      limitAfter,
      error: shownError,
      retry: () => void readAgain(),
      streak,
    }),
    [answer, limitAfter, nextDate, readAgain, shownError, state, streak, write]
  );
  return <DayCloseContext.Provider value={value}>{children}</DayCloseContext.Provider>;
}

export function useOptionalDayClose(): DayCloseContextValue | null {
  return useContext(DayCloseContext);
}
