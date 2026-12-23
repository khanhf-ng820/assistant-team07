import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useLedger } from '../context/LedgerContext';
import { addDays, MAX_VND, todayInVietnam } from '../savings/goal';
import { useOptionalSession } from '../session/SessionContext';
import { createSerialQueue } from '../storage/serialQueue';
import type { CategoryId } from '../types/transaction';
import {
  ANALYSIS_INTERVAL_MS,
  analyzeHabits,
  buildSuggestions,
  countOccurrences,
  habitKey,
  isAnalysisDue,
  occurrencesBetween,
} from './engine';
import {
  changeFixedItem,
  type FixedItem,
  type FixedItemDraft,
  fixedItemsOf,
  isFixedItem,
  newFixedItem,
  paydayOf,
  replaceBills,
  SALARY_ID,
  salaryOf,
  unpaidBillsVnd,
} from './fixedItems';
import {
  EMPTY_PLANNER_DATA,
  type Habit,
  type HabitDraft,
  type HabitSuggestionItem,
  type PlanDraft,
  type PlannedEntry,
  type PlannedOccurrence,
  type PlannerData,
  type WriteResult,
} from './types';
import { cancelPlannerReminders, reminderOwner, syncHabitReminders } from './reminders';
import { useRecordEntry } from './useRecordEntry';

export interface SuggestionEdit {
  readonly title: string;
  readonly amountVnd: number;
  readonly categoryId: CategoryId;
  /** Use this price for the habit from now on. */
  readonly remember?: boolean;
}

export interface PlannerContextValue {
  readonly today: string;
  readonly habits: readonly Habit[];
  /** One-time and weekly entries; monthly pay and bills are in `fixedItems`. */
  readonly plans: readonly PlannedEntry[];
  readonly fixedItems: readonly FixedItem[];
  /** The monthly pay; its day starts the financial month. */
  readonly salary: FixedItem | null;
  /** Everything due before today is in the ledger, except entries that wait for the student. */
  readonly isCaughtUp: boolean;
  readonly suggestions: readonly HabitSuggestionItem[];
  readonly lastAnalyzedAt: string | null;
  /** Why a planned entry that is due has not reached the ledger yet. */
  readonly postingError: string | null;
  /** Due entries that wait for the student to confirm an unusually large amount. */
  readonly largePlans: readonly PlannedEntry[];
  readonly confirmLargePlan: (id: string) => Promise<WriteResult>;
  readonly analyzeNow: () => Promise<WriteResult>;
  readonly confirmSuggestion: (
    item: HabitSuggestionItem,
    edit?: SuggestionEdit,
    options?: { readonly confirmLargeAmount?: boolean }
  ) => Promise<WriteResult>;
  readonly dismissSuggestion: (item: HabitSuggestionItem) => Promise<WriteResult>;
  readonly addHabit: (draft: HabitDraft, source: 'user' | 'chat') => Promise<WriteResult>;
  readonly updateHabit: (id: string, draft: HabitDraft) => Promise<WriteResult>;
  readonly setHabitActive: (id: string, active: boolean) => Promise<WriteResult>;
  readonly removeHabit: (id: string) => Promise<WriteResult>;
  readonly addPlan: (draft: PlanDraft, source: PlannedEntry['source']) => Promise<WriteResult>;
  /** Days already written to the ledger or skipped stay as they are. */
  readonly updatePlan: (id: string, draft: PlanDraft) => Promise<WriteResult>;
  readonly removePlan: (id: string) => Promise<WriteResult>;
  /** Adds or changes the monthly pay (there is one) or a bill, found by `id` or by its name. */
  readonly saveFixedItem: (draft: FixedItemDraft, id?: string) => Promise<WriteResult>;
  readonly replaceBills: (bills: Parameters<typeof replaceBills>[1]) => Promise<WriteResult>;
  readonly skipOccurrence: (planId: string, date: string) => Promise<WriteResult>;
  readonly occurrences: (from: string, to: string) => PlannedOccurrence[];
}

const PlannerContext = createContext<PlannerContextValue | null>(null);
const SAVE_ERROR = 'Chưa lưu được trên máy. Vui lòng thử lại.';
type Refusal = Extract<WriteResult, { ok: false }>;
const refuse = (error: string): Refusal => ({ ok: false, error });
const MAX_RESOLVED = 200;
const TITLE_MAX = 60;
/** Before any plan can start; every earlier due day is included. */
const FIRST_DAY = '2000-01-01';

function validatePlan(draft: PlanDraft): string | null {
  if (!draft.title.trim()) return 'Nhập tên khoản chi.';
  if (!validAmount(draft.amountVnd)) return 'Nhập số tiền lớn hơn 0.';
  const occurrences = countOccurrences(draft);
  if (occurrences === 0) return 'Khoảng thời gian này không có ngày nào được chọn.';
  return occurrences > 366 ? 'Chỉ đặt lịch tối đa một năm.' : null;
}

function validateFixedItem(draft: FixedItemDraft): string | null {
  if (!draft.title.trim()) return 'Nhập tên khoản cố định.';
  if (!validAmount(draft.amountVnd)) return 'Nhập số tiền lớn hơn 0.';
  return Number.isInteger(draft.monthDay) && draft.monthDay >= 1 && draft.monthDay <= 31 ? null : 'Chọn ngày từ 1 đến 31.';
}

function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function validAmount(amount: number): boolean {
  return Number.isSafeInteger(amount) && amount > 0 && amount <= MAX_VND;
}

function validateHabit(draft: HabitDraft): string | null {
  if (habitKey(draft.title).length < 2) return 'Nhập tên thói quen (ít nhất 2 ký tự).';
  if (draft.weekdays.length === 0) return 'Chọn ít nhất một ngày trong tuần.';
  if (draft.amountVnd !== null && !validAmount(draft.amountVnd)) return 'Số tiền không hợp lệ.';
  return null;
}

export function PlannerProvider({ children }: { children: React.ReactNode }) {
  const session = useOptionalSession();
  const ledger = useLedger();
  const recordEntry = useRecordEntry();
  const [data, setData] = useState<PlannerData>(session?.initialPlanner ?? EMPTY_PLANNER_DATA);
  const [today, setToday] = useState(() => todayInVietnam());
  const [postingError, setPostingError] = useState<string | null>(null);
  const [largePlanIds, setLargePlanIds] = useState<readonly string[]>([]);
  const dataRef = useRef(data);
  const [enqueue] = useState(createSerialQueue);
  const savePlanner = session?.savePlanner;
  const { historyTransactions, isHydratingBudget, isBudgetReadOnly } = ledger;
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);
  const historyRef = useRef(historyTransactions);
  useEffect(() => {
    historyRef.current = historyTransactions;
  }, [historyTransactions]);

  /**
   * One change at a time: each reads the latest data, checks it, saves it, and only then shows it.
   * A change that breaks a rule returns a refusal instead of data.
   */
  const mutate = useCallback(
    (change: (current: PlannerData) => PlannerData | Refusal): Promise<WriteResult> =>
      enqueue(async () => {
        const next = change(dataRef.current);
        if ('ok' in next) return next;
        if (next === dataRef.current) return { ok: true };
        try {
          await savePlanner?.(next);
        } catch {
          return refuse(SAVE_ERROR);
        }
        dataRef.current = next;
        setData(next);
        return { ok: true };
      }),
    [enqueue, savePlanner]
  );

  const analyzeNow = useCallback(
    () =>
      mutate((current) =>
        analyzeHabits(current, historyRef.current, todayInVietnam(), new Date().toISOString()).data
      ),
    [mutate]
  );

  // Runs when the app opens, returns to the foreground, and every hour while it stays open.
  const canAnalyze = !isHydratingBudget && historyTransactions.length > 0;
  useEffect(() => {
    const tick = () => {
      setToday(todayInVietnam());
      if (canAnalyze && isAnalysisDue(dataRef.current.lastAnalyzedAt, Date.now())) void analyzeNow();
    };
    tick();
    const timer = setInterval(tick, Math.min(60_000, ANALYSIS_INTERVAL_MS));
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') tick();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [analyzeNow, canAnalyze]);

  const owner = session ? reminderOwner(session.scope) : undefined;
  useEffect(() => {
    if (!owner) return;
    syncHabitReminders(owner, data.habits, today).catch(() => {
      // Reminders are a convenience; the cards on Menu still show the same habits.
    });
  }, [data.habits, owner, today]);
  // Signing out closes the planner; its reminders name habits, so they must not outlive the account.
  useEffect(
    () => () => {
      void cancelPlannerReminders().catch(() => {});
    },
    []
  );

  // Writes planned entries whose day has come, including days on which the app was not opened.
  const postingRef = useRef(false);
  const { showSuccessToast } = ledger;
  // In API mode the budget is read-only until the server's data arrived, and while it is offline.
  const canPost = !isHydratingBudget && !isBudgetReadOnly;
  useEffect(() => {
    if (!canPost || postingRef.current) return;
    if (occurrencesBetween(data.plans, FIRST_DAY, today).length === 0) return;
    postingRef.current = true;
    const post = async () => {
      const large = new Set<string>();
      let posted = 0;
      let failure: string | null = null;
      // Re-read every time, so days added or skipped meanwhile are respected.
      const nextDue = () =>
        occurrencesBetween(dataRef.current.plans, FIRST_DAY, today).find(
          ({ plan }) => !large.has(plan.id) || plan.largeAmountConfirmed
        );
      try {
        // Signing out closes the planner; whatever is left is written at the next sign-in.
        for (let due = nextDue(); due && isMountedRef.current; due = nextDue()) {
          const { plan, date } = due;
          const result = await recordEntry({
            key: `plan-${plan.id}-${date}`, kind: plan.kind, amountVnd: plan.amountVnd,
            categoryId: plan.categoryId, note: plan.title, date, time: '08:00', confirmLargeAmount: plan.largeAmountConfirmed,
            fixed: isFixedItem(plan),
          });
          if (!result.ok && result.needsLargeConfirmation) {
            large.add(plan.id);
            continue;
          }
          // An entry the student already deleted from the ledger counts as handled.
          if (!result.ok && result.code !== 'IDEMPOTENCY_KEY_DELETED') {
            failure = result.error;
            break;
          }
          const saved = await mutate((current) => ({
            ...current,
            plans: current.plans.map((item) =>
              item.id === plan.id ? { ...item, postedDates: [...item.postedDates, date] } : item
            ),
          }));
          if (!saved.ok) {
            failure = saved.error;
            break;
          }
          if (result.ok) posted += 1;
        }
      } finally {
        postingRef.current = false;
      }
      // The ledger, toast and planner of a closed session belong to someone else now.
      if (!isMountedRef.current) return;
      setLargePlanIds([...large]);
      setPostingError(failure && `Chưa ghi được khoản đã đặt lịch. ${failure}`);
      if (posted > 0) showSuccessToast(`Đã ghi ${posted} khoản theo lịch`);
    };
    void post();
  }, [canPost, data.plans, mutate, recordEntry, showSuccessToast, today]);

  const isCaughtUp = useMemo(
    () => occurrencesBetween(data.plans, FIRST_DAY, addDays(today, -1)).every(({ plan }) => largePlanIds.includes(plan.id)),
    [data.plans, largePlanIds, today]
  );

  // The server works out the budget but only the phone knows the payday and the bills (ADR-0010).
  const { budgetSummary, syncFixedBudget } = ledger;
  const [syncError, setSyncError] = useState<string | null>(null);
  const triedSyncRef = useRef('');
  useEffect(() => {
    // While an entry is being written, the server and the plans describe different moments.
    if (!data.hasFixedItems || !canPost || postingRef.current || !budgetSummary || budgetSummary.engine === 'local') return;
    const wanted = { payday: paydayOf(data.plans), unpaidVnd: unpaidBillsVnd(data.plans, today) };
    const isSame =
      (budgetSummary.payday ?? 1) === wanted.payday && budgetSummary.unpaid_commitments === wanted.unpaidVnd &&
      budgetSummary.savings_reserved === 0;
    // The same difference is sent once, so a server that does not take it is not asked for ever.
    const attempt = [today, wanted.payday, wanted.unpaidVnd, budgetSummary.payday, budgetSummary.unpaid_commitments, budgetSummary.savings_reserved].join('|');
    if (isSame || triedSyncRef.current === attempt) return;
    triedSyncRef.current = attempt;
    void syncFixedBudget(wanted).then((result) => {
      if (!isMountedRef.current) return;
      // It did not arrive, so the next budget that is read may try again.
      if (!result.ok && triedSyncRef.current === attempt) triedSyncRef.current = '';
      setSyncError(result.ok ? null : `Chưa cập nhật được ngày lương và khoản cố định. ${result.error}`);
    });
  }, [budgetSummary, canPost, data.hasFixedItems, data.plans, largePlanIds, syncFixedBudget, today]);

  const saveFixedItem = useCallback<PlannerContextValue['saveFixedItem']>(
    async (input, id) => {
      const draft = { ...input, title: input.title.trim().slice(0, TITLE_MAX) };
      const error = validateFixedItem(draft);
      if (error) return refuse(error);
      const now = todayInVietnam();
      return mutate((current) => {
        const existing = fixedItemsOf(current.plans).find((item) =>
          draft.kind === 'income' ? item.id === SALARY_ID : id ? item.id === id : item.kind === 'expense' && habitKey(item.title) === habitKey(draft.title)
        );
        if (id && !existing) return refuse('Khoản cố định này không còn nữa.');
        const item = existing
          ? changeFixedItem(existing, draft, now, paydayOf(current.plans))
          : newFixedItem(draft.kind === 'income' ? SALARY_ID : newId('f'), draft, now);
        const others = current.plans.filter((plan) => plan.id !== item.id);
        return { ...current, hasFixedItems: true, plans: [...others, item] };
      });
    },
    [mutate]
  );

  const addPlan = useCallback<PlannerContextValue['addPlan']>(
    async (draft, source) => {
      const error = validatePlan(draft);
      if (error) return refuse(error);
      const title = draft.title.trim().slice(0, TITLE_MAX);
      return mutate((current) => ({
        ...current,
        plans: [
          ...current.plans,
          { ...draft, title, id: newId('p'), source, skippedDates: [], postedDates: [] },
        ],
      }));
    },
    [mutate]
  );

  const updatePlan = useCallback<PlannerContextValue['updatePlan']>(
    async (id, draft) => {
      const error = validatePlan(draft);
      if (error) return refuse(error);
      const title = draft.title.trim().slice(0, TITLE_MAX);
      return mutate((current) => {
        const plan = current.plans.find((item) => item.id === id);
        if (!plan) return refuse('Lịch này không còn nữa.');
        // A different amount needs its own confirmation if it is unusually large.
        const largeAmountConfirmed = plan.amountVnd === draft.amountVnd ? plan.largeAmountConfirmed : undefined;
        return {
          ...current,
          plans: current.plans.map((item) => (item === plan ? { ...plan, ...draft, title, largeAmountConfirmed } : item)),
        };
      });
    },
    [mutate]
  );

  const addHabit = useCallback<PlannerContextValue['addHabit']>(
    async (draft, source) => {
      const error = validateHabit(draft);
      if (error) return refuse(error);
      const title = draft.title.trim().slice(0, TITLE_MAX);
      const key = habitKey(title);
      const updatedAt = new Date().toISOString();
      return mutate((current) => {
        const forgottenKeys = current.forgottenKeys.filter((item) => item !== key);
        const existing = current.habits.find((habit) => habitKey(habit.title) === key);
        // Telling the assistant again about a known habit updates it instead of duplicating it.
        const habits = existing
          ? current.habits.map((habit) =>
              habit === existing ? { ...habit, ...draft, title, source, status: 'active' as const, updatedAt } : habit
            )
          : [...current.habits, { ...draft, title, id: newId('h'), source, status: 'active' as const, updatedAt }];
        return { ...current, forgottenKeys, habits };
      });
    },
    [mutate]
  );

  const updateHabit = useCallback<PlannerContextValue['updateHabit']>(
    async (id, draft) => {
      const error = validateHabit(draft);
      if (error) return refuse(error);
      const title = draft.title.trim().slice(0, TITLE_MAX);
      return mutate((current) => {
        if (!current.habits.some((habit) => habit.id === id)) return refuse('Thói quen này không còn nữa.');
        if (current.habits.some((habit) => habit.id !== id && habitKey(habit.title) === habitKey(title))) {
          return refuse(`Đã có thói quen “${title}”.`);
        }
        return {
          ...current,
          habits: current.habits.map((habit) =>
            habit.id === id
              ? // Edited habits belong to the student: hourly analysis no longer rewrites them.
                { ...habit, ...draft, title, source: 'user', status: 'active', updatedAt: new Date().toISOString() }
              : habit
          ),
        };
      });
    },
    [mutate]
  );

  const resolve = useCallback(
    (item: HabitSuggestionItem, change: (current: PlannerData) => PlannerData = (current) => current) =>
      mutate((current) => ({
        ...change(current),
        resolvedSuggestions: [...current.resolvedSuggestions, item.id].slice(-MAX_RESOLVED),
      })),
    [mutate]
  );

  const confirmSuggestion = useCallback<PlannerContextValue['confirmSuggestion']>(
    async (item, edit, options) => {
      const amountVnd = edit?.amountVnd ?? item.suggestedVnd;
      const title = (edit?.title ?? item.habit.title).trim().slice(0, TITLE_MAX);
      const categoryId = edit?.categoryId ?? item.habit.categoryId;
      if (!title) return refuse('Nhập tên khoản chi.');
      if (!validAmount(amountVnd)) return refuse('Nhập số tiền lớn hơn 0.');
      const remember = (current: PlannerData): PlannerData =>
        edit?.remember
          ? {
              ...current,
              habits: current.habits.map((habit) =>
                habit.id === item.habit.id
                  ? { ...habit, amountVnd, source: 'user', updatedAt: new Date().toISOString() }
                  : habit
              ),
            }
          : current;
      // A habit due tomorrow is not spent yet, so it becomes a planned expense.
      if (item.when === 'tomorrow') {
        const plan: PlannedEntry = {
          id: `s-${item.id.replace(/[^a-z0-9]+/gi, '-')}`, title, kind: 'expense', categoryId, amountVnd,
          startDate: item.date, endDate: item.date, weekdays: [0, 1, 2, 3, 4, 5, 6], source: 'habit',
          skippedDates: [], postedDates: [],
        };
        return resolve(item, (current) => ({
          ...remember(current),
          plans: [...current.plans.filter(({ id }) => id !== plan.id), plan],
        }));
      }
      const recorded = await recordEntry({
        key: `habit-${item.id}`, kind: 'expense', amountVnd, categoryId, note: title, date: item.date,
        confirmLargeAmount: options?.confirmLargeAmount,
      });
      return recorded.ok ? resolve(item, remember) : recorded;
    },
    [recordEntry, resolve]
  );

  const suggestions = useMemo(
    () =>
      ledger.isBudgetAvailable
        ? buildSuggestions(data, {
            today,
            transactions: historyTransactions,
            dailyBudgetVnd: ledger.dailyBudgetLimit,
            remainingTodayVnd: ledger.dailyBudgetLimit - ledger.spentToday,
          })
        : [],
    [data, historyTransactions, ledger.dailyBudgetLimit, ledger.isBudgetAvailable, ledger.spentToday, today]
  );

  const value = useMemo<PlannerContextValue>(
    () => ({
      today,
      habits: data.habits,
      plans: data.plans.filter((plan) => !isFixedItem(plan)),
      fixedItems: fixedItemsOf(data.plans),
      salary: salaryOf(data.plans),
      isCaughtUp,
      saveFixedItem,
      replaceBills: (bills) =>
        mutate((current) => ({ ...current, hasFixedItems: true, plans: replaceBills(current.plans, bills, todayInVietnam()) })),
      suggestions,
      lastAnalyzedAt: data.lastAnalyzedAt,
      postingError: postingError ?? syncError,
      largePlans: data.plans.filter((plan) => largePlanIds.includes(plan.id) && !plan.largeAmountConfirmed),
      confirmLargePlan: (id) =>
        mutate((current) => ({
          ...current,
          plans: current.plans.map((plan) => (plan.id === id ? { ...plan, largeAmountConfirmed: true } : plan)),
        })),
      analyzeNow,
      confirmSuggestion,
      dismissSuggestion: (item) => resolve(item),
      addHabit,
      updateHabit,
      setHabitActive: (id, active) =>
        mutate((current) => ({
          ...current,
          habits: current.habits.map((habit) =>
            habit.id === id
              ? { ...habit, status: active ? 'active' : 'paused', source: 'user', updatedAt: new Date().toISOString() }
              : habit
          ),
        })),
      removeHabit: (id) =>
        mutate((current) => {
          const habit = current.habits.find((item) => item.id === id);
          if (!habit) return current;
          return {
            ...current,
            habits: current.habits.filter((item) => item.id !== id),
            forgottenKeys: [...new Set([...current.forgottenKeys, habitKey(habit.title)])],
          };
        }),
      addPlan,
      updatePlan,
      removePlan: (id) =>
        mutate((current) => ({ ...current, plans: current.plans.filter((plan) => plan.id !== id) })),
      skipOccurrence: (planId, date) =>
        mutate((current) => ({
          ...current,
          plans: current.plans.map((plan) =>
            plan.id === planId ? { ...plan, skippedDates: [...plan.skippedDates, date] } : plan
          ),
        })),
      occurrences: (from, to) => occurrencesBetween(data.plans, from, to),
    }),
    [
      addHabit, addPlan, analyzeNow, confirmSuggestion, data, isCaughtUp, largePlanIds, mutate, postingError, resolve,
      saveFixedItem, suggestions, syncError, today, updateHabit, updatePlan,
    ]
  );

  return <PlannerContext.Provider value={value}>{children}</PlannerContext.Provider>;
}

export function useOptionalPlanner(): PlannerContextValue | null {
  return useContext(PlannerContext);
}

export function usePlanner(): PlannerContextValue {
  const planner = useOptionalPlanner();
  if (!planner) throw new Error('usePlanner must be used within a PlannerProvider');
  return planner;
}

