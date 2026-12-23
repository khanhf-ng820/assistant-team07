import { useRouter } from 'expo-router';
import { useCallback, useMemo } from 'react';
import { isApiError } from '../api/errors';
import { useOptionalLedger } from '../context/LedgerContext';
import { useOptionalSession } from '../session/SessionContext';
import { type ActionContext, resolveGoal } from './appActions';
import type { AppAction } from './commands';
import { type PlannerContextValue, useOptionalPlanner } from './PlannerContext';
import type { PlannedEntry } from './types';
import { useRecordEntry } from './useRecordEntry';

export type ActionResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: string; readonly needsLargeConfirmation?: boolean };

export interface RunOptions {
  /** Stable per proposal, so tapping twice or retrying never records the money twice. */
  readonly key: string;
  readonly source: Extract<PlannedEntry['source'], 'chat' | 'voice'>;
  readonly confirmLargeAmount?: boolean;
}

export interface AppActions {
  readonly context: ActionContext;
  readonly planner: PlannerContextValue;
  readonly run: (action: AppAction, options: RunOptions) => Promise<ActionResult>;
  readonly open: (action: Extract<AppAction, { type: 'navigate' }>) => void;
}

/** Applies what the student asked for in chat or by voice, through the same writers the screens use. */
export function useAppActions(): AppActions | null {
  const router = useRouter();
  const planner = useOptionalPlanner();
  const ledger = useOptionalLedger();
  const session = useOptionalSession();
  const recordEntry = useRecordEntry();

  const goal = ledger?.activeGoal ?? null;
  const today = planner?.today;
  const habits = planner?.habits;
  const dailyLimitVnd = ledger?.dailyBudgetLimit ?? 0;
  const calculatedDailyVnd = ledger?.calculatedDailyBudget ?? 0;
  const context = useMemo<ActionContext | null>(
    () =>
      today && habits
        ? {
            today,
            habits,
            dailyLimitVnd,
            calculatedDailyVnd,
            goal: goal ? { title: goal.title, targetVnd: goal.target_amount, deadline: goal.deadline } : null,
          }
        : null,
    [calculatedDailyVnd, dailyLimitVnd, goal, habits, today]
  );

  const open = useCallback<AppActions['open']>(
    ({ route, destination }) => {
      if (route === '/transport') router.push({ pathname: '/transport', params: destination ? { destination } : {} });
      else router.push(route as never);
    },
    [router]
  );

  const saveActiveGoal = ledger?.saveActiveGoal;
  const setDailySpendTarget = session?.setDailySpendTarget;
  const run = useCallback<AppActions['run']>(
    async (action, { key, source, confirmLargeAmount }) => {
      if (!planner || !context) return { ok: false, error: 'Ứng dụng chưa sẵn sàng. Vui lòng thử lại.' };
      try {
        switch (action.type) {
          case 'navigate':
            open(action);
            return { ok: true };
          case 'set_goal': {
            const next = resolveGoal(action, context);
            if (!next) return { ok: false, error: 'Mục tiêu cần có số tiền.' };
            if (!saveActiveGoal) return { ok: false, error: 'Chưa đổi được mục tiêu. Vui lòng thử lại.' };
            const saved = await saveActiveGoal(next, context.today);
            return saved.ok ? { ok: true } : { ok: false, error: saved.error };
          }
          case 'set_daily_limit':
            if (!setDailySpendTarget) return { ok: false, error: 'Chưa đổi được mức chi. Vui lòng thử lại.' };
            await setDailySpendTarget(action.amountVnd);
            return { ok: true };
          case 'add_plan':
            return await planner.addPlan(action.draft, source);
          case 'add_habit':
            return await planner.addHabit(action.draft, 'chat');
          case 'update_habit':
            return await planner.updateHabit(action.habitId, action.draft);
          case 'remove_habit':
            return await planner.removeHabit(action.habitId);
          case 'record':
            await recordEntry({
              key, kind: action.kind, amountVnd: action.amountVnd, categoryId: action.categoryId,
              note: action.title, date: action.date, confirmLargeAmount,
            });
            return { ok: true };
        }
      } catch (error) {
        return {
          ok: false,
          error: isApiError(error) ? error.userMessage : 'Chưa lưu được thay đổi. Vui lòng thử lại.',
          needsLargeConfirmation: isApiError(error) && error.code === 'LARGE_AMOUNT_CONFIRMATION_REQUIRED',
        };
      }
    },
    [context, open, planner, recordEntry, saveActiveGoal, setDailySpendTarget]
  );

  return useMemo(() => (planner && context ? { context, planner, run, open } : null), [context, open, planner, run]);
}
