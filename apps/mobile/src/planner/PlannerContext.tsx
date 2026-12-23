import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { isApiError } from '../api/errors';
import { useLedger } from '../context/LedgerContext';
import { MAX_VND, todayInVietnam } from '../savings/goal';
import { useOptionalSession } from '../session/SessionContext';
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
  EMPTY_PLANNER_DATA,
  type Habit,
  type HabitDraft,
  type HabitSuggestionItem,
  type PlanDraft,
  type PlannedEntry,
  type PlannedOccurrence,
  type PlannerData,
} from './types';
import { syncHabitReminders } from './reminders';
import { useRecordEntry } from './useRecordEntry';

export type PlannerResult = { readonly ok: true } | { readonly ok: false; readonly error: string };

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
  readonly plans: readonly PlannedEntry[];
  readonly suggestions: readonly HabitSuggestionItem[];
  readonly lastAnalyzedAt: string | null;
  readonly postingError: string | null;
  readonly analyzeNow: () => Promise<PlannerResult>;
  readonly confirmSuggestion: (item: HabitSuggestionItem, edit?: SuggestionEdit) => Promise<PlannerResult>;
  readonly dismissSuggestion: (item: HabitSuggestionItem) => Promise<PlannerResult>;
  readonly addHabit: (draft: HabitDraft, source: 'user' | 'chat') => Promise<PlannerResult>;
  readonly updateHabit: (id: string, draft: HabitDraft) => Promise<PlannerResult>;
  readonly setHabitActive: (id: string, active: boolean) => Promise<PlannerResult>;
  readonly removeHabit: (id: string) => Promise<PlannerResult>;
  readonly addPlan: (draft: PlanDraft, source: PlannedEntry['source']) => Promise<PlannerResult>;
  readonly removePlan: (id: string) => Promise<PlannerResult>;
  readonly skipOccurrence: (planId: string, date: string) => Promise<PlannerResult>;
  readonly occurrences: (from: string, to: string) => PlannedOccurrence[];
}

const PlannerContext = createContext<PlannerContextValue | null>(null);
const SAVE_ERROR = 'Chưa lưu được trên máy. Vui lòng thử lại.';
const MAX_RESOLVED = 200;
const TITLE_MAX = 60;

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
  const dataRef = useRef(data);
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const savePlanner = session?.savePlanner;
  const { historyTransactions, isHydratingBudget } = ledger;
  const historyRef = useRef(historyTransactions);
  useEffect(() => {
    historyRef.current = historyTransactions;
  }, [historyTransactions]);

  /** One change at a time: each reads the latest data, saves it, and only then shows it. */
  const mutate = useCallback(
    (change: (current: PlannerData) => PlannerData): Promise<PlannerResult> => {
      const run = async (): Promise<PlannerResult> => {
        const next = change(dataRef.current);
        if (next === dataRef.current) return { ok: true };
        try {
          await savePlanner?.(next);
        } catch {
          return { ok: false, error: SAVE_ERROR };
        }
        dataRef.current = next;
        setData(next);
        return { ok: true };
      };
      const result = queueRef.current.then(run, run);
      queueRef.current = result;
      return result;
    },
    [savePlanner]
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

  const owner = session?.scope;
  useEffect(() => {
    if (!owner) return;
    syncHabitReminders(owner, data.habits, today).catch(() => {
      // Reminders are a convenience; the cards on Menu still show the same habits.
    });
  }, [data.habits, owner, today]);

  // Writes planned entries whose day has come, including days on which the app was not opened.
  const postingRef = useRef(false);
  const { showSuccessToast } = ledger;
  const isReady = !isHydratingBudget;
  useEffect(() => {
    if (!isReady || postingRef.current) return;
    const due = occurrencesBetween(data.plans, '2000-01-01', today);
    if (due.length === 0) return;
    postingRef.current = true;
    const post = async () => {
      let posted = 0;
      try {
        for (const { plan, date } of due) {
          await recordEntry({
            key: `plan-${plan.id}-${date}`, kind: plan.kind, amountVnd: plan.amountVnd,
            categoryId: plan.categoryId, note: plan.title, date, time: '08:00',
          });
          const saved = await mutate((current) => ({
            ...current,
            plans: current.plans.map((item) =>
              item.id === plan.id ? { ...item, postedDates: [...item.postedDates, date] } : item
            ),
          }));
          if (!saved.ok) throw new Error(saved.error);
          posted += 1;
        }
        setPostingError(null);
      } catch (error) {
        setPostingError(
          isApiError(error) ? error.userMessage : 'Chưa ghi được khoản đã đặt lịch. Ứng dụng sẽ thử lại khi bạn mở lại.'
        );
      } finally {
        postingRef.current = false;
        if (posted > 0) showSuccessToast(`Đã ghi ${posted} khoản theo lịch chi`);
      }
    };
    void post();
  }, [data.plans, isReady, mutate, recordEntry, showSuccessToast, today]);

  const addPlan = useCallback<PlannerContextValue['addPlan']>(
    async (draft, source) => {
      const title = draft.title.trim().slice(0, TITLE_MAX);
      if (!title) return { ok: false, error: 'Nhập tên khoản chi.' };
      if (!validAmount(draft.amountVnd)) return { ok: false, error: 'Nhập số tiền lớn hơn 0.' };
      const occurrences = countOccurrences(draft);
      if (occurrences === 0) return { ok: false, error: 'Khoảng thời gian này không có ngày nào được chọn.' };
      if (occurrences > 366) return { ok: false, error: 'Chỉ đặt lịch tối đa một năm.' };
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

  const addHabit = useCallback<PlannerContextValue['addHabit']>(
    async (draft, source) => {
      const error = validateHabit(draft);
      if (error) return { ok: false, error };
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
      if (error) return { ok: false, error };
      const title = draft.title.trim().slice(0, TITLE_MAX);
      if (dataRef.current.habits.some((habit) => habit.id !== id && habitKey(habit.title) === habitKey(title))) {
        return { ok: false, error: `Đã có thói quen “${title}”.` };
      }
      return mutate((current) => ({
        ...current,
        habits: current.habits.map((habit) =>
          habit.id === id
            ? // Edited habits belong to the student: hourly analysis no longer rewrites them.
              { ...habit, ...draft, title, source: 'user', status: 'active', updatedAt: new Date().toISOString() }
            : habit
        ),
      }));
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
    async (item, edit) => {
      const amountVnd = edit?.amountVnd ?? item.suggestedVnd;
      const title = (edit?.title ?? item.habit.title).trim().slice(0, TITLE_MAX);
      const categoryId = edit?.categoryId ?? item.habit.categoryId;
      if (!title) return { ok: false, error: 'Nhập tên khoản chi.' };
      if (!validAmount(amountVnd)) return { ok: false, error: 'Nhập số tiền lớn hơn 0.' };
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
      try {
        await recordEntry({ key: `habit-${item.id}`, kind: 'expense', amountVnd, categoryId, note: title, date: item.date });
      } catch (error) {
        return { ok: false, error: isApiError(error) ? error.userMessage : 'Chưa lưu được khoản chi. Vui lòng thử lại.' };
      }
      return resolve(item, remember);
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
      plans: data.plans,
      suggestions,
      lastAnalyzedAt: data.lastAnalyzedAt,
      postingError,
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
      addHabit, addPlan, analyzeNow, confirmSuggestion, data, mutate, postingError, resolve, suggestions, today, updateHabit,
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

