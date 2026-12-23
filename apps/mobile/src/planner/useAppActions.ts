import { useRouter } from 'expo-router';
import { useCallback, useMemo } from 'react';
import { BUDGET_READ_ONLY_MESSAGE, computeAllocatablePool, useOptionalLedger } from '../context/LedgerContext';
import { useOptionalNotifications } from '../context/NotificationContext';
import { useOptionalThemeMode } from '../context/ThemeContext';
import { useOptionalVoiceCapture } from '../context/VoiceCaptureContext';
import { useStudentProfile } from '../profile/useStudentProfile';
import { useOptionalDayClose } from '../savings/DayCloseContext';
import { useOptionalSession } from '../session/SessionContext';
import { ACTION_META } from './actionMeta';
import { type ActionContext, type MoneyContext, resolveGoal } from './appActions';
import type { AppAction, RecordedEntry } from './commands';
import { type PlannerContextValue, useOptionalPlanner } from './PlannerContext';
import { buildSolutions, type Solution } from './solutions';
import type { PlannedEntry, WriteResult } from './types';
import { toWriteFailure, useRecordEntry } from './useRecordEntry';

export interface RunOptions {
  /** Stable per proposal, so tapping twice or retrying never records the money twice. */
  readonly key: string;
  readonly source: Extract<PlannedEntry['source'], 'chat' | 'voice'>;
  readonly confirmLargeAmount?: boolean;
  /** Why savings are taken out; required for `withdraw_savings`. */
  readonly reason?: string;
}

export interface AppActions {
  readonly context: ActionContext;
  readonly planner: PlannerContextValue;
  readonly run: (action: AppAction, options: RunOptions) => Promise<WriteResult>;
  /** Solutions worked out on the device from the current numbers. */
  readonly solutions: readonly Solution[];
  /** Looks at the ledger again now instead of at the next hourly pass. */
  readonly refresh: () => Promise<WriteResult>;
  readonly open: (action: Extract<AppAction, { type: 'navigate' }>) => void;
}

/** Enough to find "khoản vừa ghi" or a purchase of the last days by name. */
const RECENT_ENTRIES = 60;

/** Applies what the student asked for in chat or by voice, through the same writers the screens use. */
export function useAppActions(): AppActions | null {
  const router = useRouter();
  const planner = useOptionalPlanner();
  const ledger = useOptionalLedger();
  const session = useOptionalSession();
  const recordEntry = useRecordEntry();
  const openVoiceCapture = useOptionalVoiceCapture()?.openVoiceCapture;

  const goal = ledger?.activeGoal ?? null;
  const today = planner?.today;
  const habits = planner?.habits;
  const dailyLimitVnd = ledger?.isBudgetAvailable ? ledger.dailyBudgetLimit : null;
  const calculatedDailyVnd = ledger?.isBudgetAvailable ? ledger.calculatedDailyBudget : null;
  const plans = planner?.plans;
  const fixedItems = planner?.fixedItems;
  const payday = ledger?.payday;
  const student = useStudentProfile();
  const profile = student?.profile ?? null;
  const dayClose = useOptionalDayClose();
  const autoSave = dayClose?.autoSave ?? null;
  const shortDay = dayClose?.pending[0] ?? null;
  const remainingVnd = ledger?.remainingBalance;
  const history = ledger?.historyTransactions;
  const entries = useMemo<readonly RecordedEntry[]>(
    () =>
      [...(history ?? [])]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.date.localeCompare(a.date))
        .slice(0, RECENT_ENTRIES)
        .map(({ id, note, amount, date }) => ({ id, title: note, amountVnd: amount, date })),
    [history]
  );
  const budget = ledger?.isBudgetAvailable ? ledger.budgetSummary : null;
  const savedVnd = goal?.allocated_amount ?? 0;
  // An outdated history could ask for a deposit that was already made.
  const movements = ledger?.savingsHistoryError ? null : ledger?.savingsMovements;
  const money = useMemo<MoneyContext | null>(
    () =>
      budget && today
        ? {
            savedVnd,
            remainingVnd,
            savedTodayVnd: movements
              ? movements.reduce((sum, { kind, amount, date }) => (kind === 'deposit' && date === today ? sum + amount : sum), 0)
              : null,
            allocatableVnd: computeAllocatablePool(budget.cash, budget.unpaid_commitments, budget.savings_allocated),
            safeToSpendVnd: budget.safe_to_spend,
            spentTodayVnd: budget.spent_today,
            daysRemaining: budget.days_remaining,
          }
        : null,
    [budget, movements, remainingVnd, savedVnd, today]
  );
  const usualDailyLimitVnd = ledger?.isBudgetAvailable
    ? (ledger.dailySpendTargetVnd ?? ledger.calculatedDailyBudget)
    : null;
  const getDailyLimit = ledger?.isBudgetAvailable ? ledger.getDailyLimit : undefined;
  const context = useMemo<ActionContext | null>(
    () =>
      today && habits
        ? {
            today,
            habits,
            plans,
            fixedItems,
            payday,
            autoSave,
            shortDay,
            profile,
            entries,
            money,
            usualDailyLimitVnd,
            getDailyLimit,
            dailyLimitVnd,
            calculatedDailyVnd,
            goal: goal ? { title: goal.title, targetVnd: goal.target_amount, deadline: goal.deadline } : null,
          }
        : null,
    [
      autoSave, calculatedDailyVnd, dailyLimitVnd, entries, fixedItems, getDailyLimit, goal, habits, money, payday, plans, profile,
      shortDay, today, usualDailyLimitVnd,
    ]
  );

  const open = useCallback<AppActions['open']>(
    ({ route, destination }) => {
      // Recording is a sheet over the current screen, not a screen of its own.
      if (route === '/capture/voice' && openVoiceCapture) openVoiceCapture();
      else if (route === '/transport') router.push({ pathname: '/transport', params: destination ? { destination } : {} });
      else router.push(route as never);
    },
    [openVoiceCapture, router]
  );

  const saveActiveGoal = ledger?.saveActiveGoal;
  const isBudgetReadOnly = ledger?.isBudgetReadOnly ?? false;
  const allocateToActiveGoal = ledger?.allocateToActiveGoal;
  const withdrawFromActiveGoal = ledger?.withdrawFromActiveGoal;
  const deleteTransaction = ledger?.deleteTransaction;
  const setDailySpendTarget = session?.setDailySpendTarget;
  const setDayLimit = session?.setDayLimit;
  const setAssistantBubble = session?.setAssistantBubble;
  const setThemeMode = useOptionalThemeMode()?.setMode;
  const isBalanceVisible = ledger?.isBalanceVisible;
  const toggleBalanceVisibility = ledger?.toggleBalanceVisibility;
  const notifications = useOptionalNotifications();
  const toggleNotifications = notifications?.toggleNotifications;
  const updateEveningTime = notifications?.updateEveningTime;
  // Its writers do nothing while the saved settings could not be read.
  const canChangeReminders = notifications ? notifications.preferencesLoadStatus !== 'error' : false;
  const answerShortDay = dayClose?.answer;
  const setAutoSave = dayClose?.setAutoSave;
  const run = useCallback<AppActions['run']>(
    async (action, { key, source, confirmLargeAmount, reason }) => {
      if (!planner || !context) return { ok: false, error: 'Ứng dụng chưa sẵn sàng. Vui lòng thử lại.' };
      if (ACTION_META[action.type].writesBudget && isBudgetReadOnly) return { ok: false, error: BUDGET_READ_ONLY_MESSAGE };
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
          case 'set_day_limit':
            if (!setDayLimit) return { ok: false, error: 'Chưa đổi được hạn mức. Vui lòng thử lại.' };
            await setDayLimit(action.date, action.amountVnd);
            return { ok: true };
          case 'save_money':
          case 'withdraw_savings': {
            if (!allocateToActiveGoal || !withdrawFromActiveGoal) return { ok: false, error: 'Sổ chi tiêu chưa sẵn sàng.' };
            const moved =
              action.type === 'save_money'
                ? await allocateToActiveGoal(action.amountVnd, context.today, key)
                : await withdrawFromActiveGoal(action.amountVnd, reason ?? action.reason ?? '', context.today, key);
            return moved.ok ? { ok: true } : { ok: false, error: moved.error };
          }
          case 'set_balance_visible':
            if (!toggleBalanceVisibility) return { ok: false, error: 'Chưa đổi được cách hiện số dư.' };
            if (isBalanceVisible !== action.visible) toggleBalanceVisibility();
            return { ok: true };
          case 'set_notifications': {
            if (!toggleNotifications) return { ok: false, error: 'Chưa đổi được thông báo.' };
            const isEnabled = await toggleNotifications(action.enabled);
            if (isEnabled === action.enabled) return { ok: true };
            return {
              ok: false,
              error: action.enabled
                ? 'Điện thoại chưa cho phép thông báo. Bạn bật quyền trong cài đặt máy nhé.'
                : 'Chưa tắt được thông báo. Vui lòng thử lại.',
            };
          }
          case 'set_reminder_time':
            if (!updateEveningTime || !canChangeReminders) return { ok: false, error: 'Chưa đọc được cài đặt thông báo. Bạn thử lại nhé.' };
            await updateEveningTime(action.hour, action.minute);
            return { ok: true };
          case 'set_habit_active':
            return await planner.setHabitActive(action.habitId, action.active);
          case 'answer_short_day':
            if (!answerShortDay || !context.shortDay) return { ok: false, error: 'Hiện không có ngày nào đang chờ bạn quyết định.' };
            return await answerShortDay(context.shortDay, action.answer);
          case 'set_auto_save':
            return setAutoSave ? await setAutoSave(action.enabled) : { ok: false, error: 'Chưa đổi được cài đặt.' };
          case 'set_profile':
            if (!student) return { ok: false, error: 'Chưa đọc được hồ sơ.' };
            await student.save({
              ...student.profile,
              ...(action.fullName ? { fullName: action.fullName } : {}),
              ...(action.school ? { schoolSubtitle: action.school } : {}),
              ...(action.occupation ? { occupation: action.occupation } : {}),
            });
            return { ok: true };
          case 'set_fixed_item':
            return await planner.saveFixedItem(action.draft, action.itemId);
          case 'remove_fixed_item':
            return await planner.removePlan(action.itemId);
          case 'skip_plan_day':
            return await planner.skipOccurrence(action.planId, action.date);
          case 'set_theme':
            if (!setThemeMode) return { ok: false, error: 'Chưa đổi được giao diện.' };
            setThemeMode(action.mode);
            return { ok: true };
          case 'set_bubble':
            if (!setAssistantBubble) return { ok: false, error: 'Chưa đổi được bong bóng trợ lý.' };
            await setAssistantBubble({ visible: action.visible });
            return { ok: true };
          case 'remove_entry': {
            if (!deleteTransaction) return { ok: false, error: 'Sổ chi tiêu chưa sẵn sàng.' };
            const removed = await deleteTransaction(action.entry.id);
            return removed.ok ? { ok: true } : { ok: false, error: removed.error };
          }
          case 'update_plan':
            return await planner.updatePlan(action.planId, action.draft);
          case 'remove_plan':
            return await planner.removePlan(action.planId);
          case 'add_plan':
            return await planner.addPlan(action.draft, source);
          case 'add_habit':
            return await planner.addHabit(action.draft, 'chat');
          case 'update_habit':
            return await planner.updateHabit(action.habitId, action.draft);
          case 'remove_habit':
            return await planner.removeHabit(action.habitId);
          case 'record':
            return await recordEntry({
              key, kind: action.kind, amountVnd: action.amountVnd, categoryId: action.categoryId,
              note: action.title, date: action.date, confirmLargeAmount,
            });
        }
      } catch (error) {
        return toWriteFailure(error, 'Chưa lưu được thay đổi. Vui lòng thử lại.');
      }
    },
    [
      allocateToActiveGoal, answerShortDay, canChangeReminders, context, deleteTransaction, isBalanceVisible, isBudgetReadOnly, open, planner, recordEntry,
      saveActiveGoal, setAssistantBubble, setAutoSave, setDailySpendTarget, setDayLimit, setThemeMode, student,
      toggleBalanceVisibility, toggleNotifications, updateEveningTime, withdrawFromActiveGoal,
    ]
  );

  const solutions = useMemo(() => (context ? buildSolutions(context, history ?? []) : []), [context, history]);

  return useMemo(
    () => (planner && context ? { context, planner, run, open, solutions, refresh: planner.analyzeNow } : null),
    [context, open, planner, run, solutions]
  );
}
