import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { getAppUsage, isAppUsageAvailable, isAppUsageGranted, openAppUsageSettings } from '../../modules/app-usage/src';
import { setLargeAmountThreshold } from '../../modules/notification-capture/src';
import type { SpendingCoachRequest, SpendingCoachResponse } from '../api/contracts';
import { useAuth } from '../auth/AuthContext';
import { useLedger } from '../context/LedgerContext';
import { useOptionalNotifications } from '../context/NotificationContext';
import { usePlanner } from '../planner/PlannerContext';
import type { WriteResult } from '../planner/types';
import { addDays } from '../savings/goal';
import { deviceJsonStore, type JsonStore } from '../storage/jsonStore';
import { createSerialQueue } from '../storage/serialQueue';
import { isDailyExpense, type Transaction } from '../types/transaction';
import { readCoachDocument } from './document';
import {
  digestId, type DigestPeriod, DIGEST_TIME, expensesOn, fingerprint, genericDigest, largeAmountThreshold, learnMealWindows,
  mealReminderAt, mergeEntries, missingMeals, momentAt, nextDigests, planEntries, recentUsageTopics, REVIEW_TIME, reviewDay,
  toMinutes, USAGE_TIME,
} from './engine';
import { allowCoachNotifications, cancelCoachNotifications, presentCoachNotification, syncCoachNotifications } from './notifications';
import { type AppUsage, type CoachDocument, type CoachEntry, type CoachKind, type CoachVerdict, EMPTY_COACH, MEAL_LABELS, type MealId, type MealWindow } from './types';

const DEBOUNCE_MS = 1_500;
const USAGE_RETRY_MS = 60 * 60_000;
const USAGE_DAYS = 7;
const KEPT_VERDICTS_DAYS = 8;
const SAVE_ERROR = 'Chưa lưu được trên máy. Vui lòng thử lại.';
const PERMISSION_ERROR = 'Điện thoại đang chặn thông báo của CARENTA. Bật lại trong phần Cài đặt.';

export type CoachTest = 'large_transaction' | 'over_budget' | 'meal' | 'day_review' | 'digest_week' | 'digest_month' | 'digest_year' | 'app_usage' | 'scheduled';

export type CoachTestResult =
  | { readonly ok: true; readonly title: string; readonly note: string }
  | { readonly ok: false; readonly error: string };

export type UsageAccess = 'unavailable' | 'denied' | 'granted';

export interface CoachContextValue {
  readonly status: 'loading' | 'ready' | 'error';
  readonly document: CoachDocument;
  readonly usageAccess: UsageAccess;
  readonly isOverBudgetOn: boolean;
  /** The budget warning of the notification settings is the one that speaks, with or without the manager. */
  readonly isWarnedElsewhere: boolean;
  readonly retry: () => void;
  readonly setEnabled: (enabled: boolean) => Promise<WriteResult>;
  readonly setKind: (kind: CoachKind, enabled: boolean) => Promise<WriteResult>;
  readonly setMealWindow: (
    meal: MealId, change: (window: MealWindow) => Partial<Pick<MealWindow, 'start' | 'end' | 'enabled'>>
  ) => Promise<WriteResult>;
  /** Forgets the student's own times, so CARENTA learns them again. */
  readonly resetMealWindow: (meal: MealId) => Promise<WriteResult>;
  readonly openUsageSettings: () => Promise<boolean>;
  readonly sendTest: (test: CoachTest) => Promise<CoachTestResult>;
}

const CoachContext = createContext<CoachContextValue | null>(null);

const SAMPLE_USAGE: AppUsage[] = [{ group: 'game', minutes: 900, night_minutes: 120 }];

const windowsOf = (windows: readonly MealWindow[]) => windows.map(({ meal, start, end }) => ({ meal, start, end }));

export function CoachProvider({ children, scope, store = deviceJsonStore, nowProvider = () => new Date() }: {
  children: React.ReactNode; scope: string; store?: JsonStore; nowProvider?: () => Date;
}) {
  const { apiClient, isApiConfigured } = useAuth();
  const { historyTransactions, isHydratingBudget, isBudgetAvailable, dailyBudgetLimit } = useLedger();
  const { today } = usePlanner();
  const notifications = useOptionalNotifications();
  const [document, setDocument] = useState<CoachDocument>(EMPTY_COACH);
  const [status, setStatus] = useState<CoachContextValue['status']>('loading');
  const [attempt, setAttempt] = useState(0);
  const [wakeUp, setWakeUp] = useState(0);
  const [usageAccess, setUsageAccess] = useState<UsageAccess>('unavailable');
  const [enqueue] = useState(createSerialQueue);
  const [enqueueRefresh] = useState(createSerialQueue);
  const [now] = useState(() => nowProvider);
  const documentRef = useRef(document);
  const isMountedRef = useRef(true);
  const usageTriedAtRef = useRef(0);

  // One switch for both budget warnings. The existing one speaks when CARENTA's notifications are on;
  // the manager speaks only in its place, so the student is never warned twice.
  const isOverBudgetOn = notifications?.preferences.overspendingAlertsEnabled ?? false;
  const isWarnedElsewhere = isOverBudgetOn && Boolean(notifications?.preferences.enabled);
  const toggleOverspendingAlerts = notifications?.toggleOverspendingAlerts;
  const canChangeOverBudget = notifications?.preferencesLoadStatus !== 'error';
  const latest = {
    transactions: historyTransactions, today, shouldWarnOverBudget: isOverBudgetOn && !isWarnedElsewhere,
    dailyLimitVnd: isBudgetAvailable && dailyBudgetLimit > 0 ? dailyBudgetLimit : null,
  };
  const latestRef = useRef(latest);
  useEffect(() => {
    latestRef.current = latest;
  });

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      void cancelCoachNotifications().catch(() => {});
      void setLargeAmountThreshold(null).catch(() => {});
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    store.read(`coach-${scope}`).then(readCoachDocument).then(
      (saved) => {
        if (cancelled) return;
        documentRef.current = saved;
        setDocument(saved);
        setStatus('ready');
      },
      () => {
        if (!cancelled) setStatus('error');
      }
    );
    return () => {
      cancelled = true;
    };
  }, [attempt, scope, store]);

  /** One change at a time; each is saved before it is shown. */
  const mutate = useCallback(
    (change: (current: CoachDocument) => CoachDocument): Promise<WriteResult> =>
      enqueue(async () => {
        const next = change(documentRef.current);
        if (next === documentRef.current) return { ok: true };
        try {
          await store.write(`coach-${scope}`, next);
        } catch {
          return { ok: false, error: SAVE_ERROR };
        }
        documentRef.current = next;
        if (isMountedRef.current) setDocument(next);
        return { ok: true };
      }),
    [enqueue, scope, store]
  );

  const ask = useCallback(
    async (request: Omit<SpendingCoachRequest, 'daily_limit'>): Promise<SpendingCoachResponse | null> => {
      if (!isApiConfigured) return null;
      const limit = latestRef.current.dailyLimitVnd;
      try {
        const answer = await apiClient.judgeSpending({ ...request, ...(limit ? { daily_limit: limit } : {}) });
        return answer.decision === 'unavailable' ? null : answer;
      } catch {
        // Offline or signed out: the fixed rules stay in place.
        return null;
      }
    },
    [apiClient, isApiConfigured]
  );

  /** What AI could improve right now, with a key that changes when its facts change. */
  const pendingQuestions = useCallback((current: CoachDocument) => {
    const { transactions, today: date, dailyLimitVnd } = latestRef.current;
    const { settings, mealWindows, entries } = current;
    const moment = now();
    const expenses = expensesOn(transactions, date);
    const enabledWindows = mealWindows.filter(({ enabled }) => enabled);
    const extra = JSON.stringify(windowsOf(enabledWindows));
    const questions: { id: string; key: string; request: Omit<SpendingCoachRequest, 'daily_limit'> }[] = [];
    const push = (id: string, key: string, request: Omit<SpendingCoachRequest, 'daily_limit' | 'today'>, day = date) =>
      questions.push({ id, key, request: { ...request, today: day } });

    // A day without expenses needs no judgement.
    if (expenses.length > 0) {
      const key = fingerprint(expenses, extra);
      if (settings.kinds.meal) {
        for (const window of missingMeals(expenses, enabledWindows)) {
          if (mealReminderAt(date, window) > moment) {
            push(`meal-${window.meal}-${date}`, key, { kind: 'meal_check', meal: window.meal, meal_windows: windowsOf(enabledWindows) });
          }
        }
      }
      if (settings.kinds.day_review && momentAt(date, REVIEW_TIME) > moment) {
        push(`review-${date}`, key, { kind: 'day_review', meal_windows: windowsOf(enabledWindows) });
      }
    }
    if (settings.kinds.digest) {
      const inPeriod = (period: DigestPeriod, end: string) => {
        const start = period === 'week' ? addDays(end, -6) : period === 'month' ? `${end.slice(0, 7)}-01` : `${end.slice(0, 4)}-01-01`;
        return transactions.filter((tx) => isDailyExpense(tx) && tx.date >= start && tx.date <= end);
      };
      for (const { period, end } of nextDigests(date)) {
        if (end === date && momentAt(end, DIGEST_TIME) > moment) {
          push(digestId(period, end), fingerprint(inPeriod(period, end), String(dailyLimitVnd)), { kind: 'digest', period });
        }
      }
      // The app stayed closed when the period ended: the list still gets a title written by AI.
      for (const entry of entries) {
        const match = /^digest-(week|month|year)-(.+)$/.exec(entry.id);
        if (match && entry.writtenBy === 'rules' && new Date(entry.at) <= moment && match[2] >= addDays(date, -KEPT_VERDICTS_DAYS)) {
          const period = match[1] as DigestPeriod;
          push(entry.id, fingerprint(inPeriod(period, match[2])), { kind: 'digest', period }, match[2]);
        }
      }
    }
    return questions;
  }, [now]);

  const checkUsage = useCallback(async () => {
    const current = documentRef.current;
    const { today: date } = latestRef.current;
    if (!current.settings.kinds.app_usage || !isApiConfigured || current.usageCheckedOn === date) return;
    if (now().getTime() - usageTriedAtRef.current < USAGE_RETRY_MS) return;
    const excluded = recentUsageTopics(current.usageSent, now());
    if (excluded === null || !(await isAppUsageGranted().catch(() => false))) return;
    usageTriedAtRef.current = now().getTime();
    const usage = await getAppUsage(USAGE_DAYS).catch(() => []);
    if (usage.length === 0) return;
    const answer = await ask({ kind: 'app_usage', today: date, usage, excluded_topics: excluded });
    if (!answer || !isMountedRef.current) return;
    await mutate((latestDocument) => {
      const checked = { ...latestDocument, usageCheckedOn: date };
      const { topic, title, body } = answer;
      // The student may have switched it off while AI was answering.
      if (answer.decision !== 'notify' || !topic || !title || !body || !latestDocument.settings.enabled || !latestDocument.settings.kinds.app_usage) return checked;
      const evening = momentAt(date, USAGE_TIME);
      const at = (evening > now() ? evening : momentAt(addDays(date, 1), USAGE_TIME)).toISOString();
      return {
        ...checked,
        usageSent: { ...checked.usageSent, [topic]: at },
        entries: [...checked.entries, { id: `usage-${date}`, kind: 'app_usage', title, body, at, route: '/reports', writtenBy: 'ai' }],
      };
    });
  }, [ask, isApiConfigured, mutate, now]);

  /** Plans with the fixed rules first, so a slow or missing AI never costs a reminder. */
  const refresh = useCallback(async () => {
    const replan = async () => {
      await mutate((current) => {
        const { transactions, today: date } = latestRef.current;
        const mealWindows = learnMealWindows(current.mealWindows, transactions, date);
        const learned = { ...current, mealWindows };
        // An answer about expenses that changed since is worse than none.
        const keys = new Map(pendingQuestions(learned).map(({ id, key }) => [id, key]));
        const oldest = addDays(date, -KEPT_VERDICTS_DAYS);
        const verdicts = Object.fromEntries(
          Object.entries(current.verdicts).filter(([id, { key }]) => id.slice(-10) >= oldest && (!keys.has(id) || keys.get(id) === key))
        );
        const next = { ...learned, verdicts };
        const moment = now();
        const entries = mergeEntries(next.entries, planEntries({ document: next, transactions, today: date, now: moment }), moment);
        const result = { ...next, entries };
        return JSON.stringify(result) === JSON.stringify(current) ? current : result;
      });
      if (isMountedRef.current) await syncCoachNotifications(documentRef.current.entries, now());
    };

    await replan();
    if (!documentRef.current.settings.enabled || !isMountedRef.current) return;

    const { transactions, today: date, dailyLimitVnd, shouldWarnOverBudget } = latestRef.current;
    const overId = `over-${date}`;
    const spent = expensesOn(transactions, date).reduce((sum, tx) => sum + tx.amount, 0);
    if (shouldWarnOverBudget && dailyLimitVnd && spent > dailyLimitVnd &&
      !documentRef.current.entries.some(({ id }) => id === overId)) {
      const entry: CoachEntry = { ...overBudgetText(), id: overId, kind: 'over_budget', at: now().toISOString(), route: '/reports', writtenBy: 'rules' };
      const saved = await mutate((current) => ({ ...current, entries: [...current.entries, entry] }));
      if (saved.ok && isMountedRef.current) await presentCoachNotification(entry);
    }

    const answers: Record<string, CoachVerdict> = {};
    const questions = pendingQuestions(documentRef.current).filter(({ id, key }) => documentRef.current.verdicts[id]?.key !== key);
    await Promise.all(questions.map(async ({ id, key, request }) => {
      const answer = await ask(request);
      if (answer) answers[id] = { key, notify: answer.decision === 'notify', title: answer.title, body: answer.body };
    }));
    if (!isMountedRef.current) return;
    if (Object.keys(answers).length > 0) {
      await mutate((current) => ({
        ...current,
        verdicts: { ...current.verdicts, ...answers },
        entries: current.entries.map((entry) => {
          const answer = answers[entry.id];
          const isPastDigest = entry.kind === 'digest' && new Date(entry.at) <= now();
          return isPastDigest && answer?.title && answer.body ? { ...entry, title: answer.title, body: answer.body, writtenBy: 'ai' } : entry;
        }),
      }));
    }
    await checkUsage();
    if (isMountedRef.current) await replan();
  }, [ask, checkUsage, mutate, now, pendingQuestions]);

  useEffect(() => {
    const wake = () => {
      setWakeUp((count) => count + 1);
      if (!isAppUsageAvailable()) return;
      void isAppUsageGranted().then((granted) => {
        if (isMountedRef.current) setUsageAccess(granted ? 'granted' : 'denied');
      }).catch(() => {});
    };
    wake();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') wake();
    });
    return () => subscription?.remove?.();
  }, []);

  const { settings, mealWindows } = document;
  const canPlan = status === 'ready' && !isHydratingBudget;
  useEffect(() => {
    if (!canPlan) return;
    // Several changes in a row, such as a day of scanned receipts, are judged once.
    const timer = setTimeout(() => {
      void enqueueRefresh(refresh).catch(() => {
        // The phone refused a reminder; the next change or return to the app tries again.
      });
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [canPlan, dailyBudgetLimit, enqueueRefresh, historyTransactions, mealWindows, refresh, settings, today, wakeUp]);

  // Notification Capture runs without JavaScript, so it needs the amount beforehand.
  const threshold = useMemo(
    () => (settings.enabled && settings.kinds.large_transaction ? largeAmountThreshold(historyTransactions, today) : null),
    [historyTransactions, settings, today]
  );
  useEffect(() => {
    if (canPlan) void setLargeAmountThreshold(threshold).catch(() => {});
  }, [canPlan, threshold, wakeUp]);

  const setEnabled = useCallback<CoachContextValue['setEnabled']>(
    async (enabled) => {
      if (enabled && !(await allowCoachNotifications())) return { ok: false, error: PERMISSION_ERROR };
      return mutate((current) => ({ ...current, settings: { ...current.settings, enabled } }));
    },
    [mutate]
  );
  const setKind = useCallback<CoachContextValue['setKind']>(
    async (kind, enabled) => {
      if (kind === 'over_budget') {
        if (!toggleOverspendingAlerts || !canChangeOverBudget) return { ok: false, error: SAVE_ERROR };
        await toggleOverspendingAlerts(enabled);
        return { ok: true };
      }
      return mutate((current) => ({ ...current, settings: { ...current.settings, kinds: { ...current.settings.kinds, [kind]: enabled } } }));
    },
    [canChangeOverBudget, mutate, toggleOverspendingAlerts]
  );
  const setMealWindow = useCallback<CoachContextValue['setMealWindow']>(
    async (meal, change) => {
      let isRefused = false;
      // Judged inside the queue, on the window that the taps before this one left behind.
      const result = await mutate((current) => {
        const mealWindows = current.mealWindows.map((item): MealWindow =>
          item.meal === meal ? { ...item, ...change(item), source: 'user' } : item
        );
        isRefused = mealWindows.some((item) => item.meal === meal && toMinutes(item.end) - toMinutes(item.start) < 15);
        return isRefused ? current : { ...current, mealWindows };
      });
      return isRefused ? { ok: false, error: 'Giờ kết thúc phải sau giờ bắt đầu ít nhất 15 phút.' } : result;
    },
    [mutate]
  );
  const resetMealWindow = useCallback<CoachContextValue['resetMealWindow']>(
    (meal) =>
      mutate((current) => ({
        ...current,
        mealWindows: current.mealWindows.map((item) => (item.meal === meal ? EMPTY_COACH.mealWindows.find((window) => window.meal === meal)! : item)),
      })),
    [mutate]
  );

  const sendTest = useCallback<CoachContextValue['sendTest']>(
    async (test) => {
      try {
        if (!(await allowCoachNotifications())) return { ok: false, error: PERMISSION_ERROR };
        const { transactions, today: date } = latestRef.current;
        const windows = documentRef.current.mealWindows;
        const { entry, note } = await buildTest(test, { ask, transactions, date, windows });
        const isLater = test === 'scheduled';
        const saved: CoachEntry = {
          ...entry, id: `test-${test}`, isTest: true, at: new Date(now().getTime() + (isLater ? 60_000 : 0)).toISOString(),
        };
        const result = await mutate((current) => ({
          ...current, entries: [...current.entries.filter(({ id }) => id !== saved.id), saved],
        }));
        if (!result.ok) return { ok: false, error: result.error };
        if (isLater) await syncCoachNotifications(documentRef.current.entries, now());
        else await presentCoachNotification(saved);
        return { ok: true, title: saved.title, note };
      } catch {
        return { ok: false, error: 'Chưa gửi được thông báo thử. Vui lòng thử lại.' };
      }
    },
    [ask, mutate, now]
  );

  const value = useMemo<CoachContextValue>(
    () => ({
      status, document, usageAccess, isOverBudgetOn, isWarnedElsewhere, setEnabled, setKind, setMealWindow, resetMealWindow, sendTest,
      openUsageSettings: openAppUsageSettings,
      retry: () => {
        setStatus('loading');
        setAttempt((count) => count + 1);
      },
    }),
    [document, isOverBudgetOn, isWarnedElsewhere, resetMealWindow, sendTest, setEnabled, setKind, setMealWindow, status, usageAccess]
  );
  return <CoachContext.Provider value={value}>{children}</CoachContext.Provider>;
}

export function useOptionalCoach(): CoachContextValue | null {
  return useContext(CoachContext);
}

function overBudgetText() {
  return { title: 'Hôm nay bạn đã vượt hạn mức', body: 'Mở CARENTA để xem cách cân lại những ngày sau nhé.' };
}

type TestEntry = Pick<CoachEntry, 'kind' | 'title' | 'body' | 'route' | 'writtenBy'>;

/** The same questions as the real reminders, but AI always writes a text. */
async function buildTest(
  test: CoachTest,
  input: {
    readonly ask: (request: Omit<SpendingCoachRequest, 'daily_limit'>) => Promise<SpendingCoachResponse | null>;
    readonly transactions: readonly Transaction[];
    readonly date: string;
    readonly windows: readonly MealWindow[];
  }
): Promise<{ readonly entry: TestEntry; readonly note: string }> {
  const { ask, transactions, date, windows } = input;
  const enabled = windows.filter((window) => window.enabled);
  const withAi = async (
    request: Omit<SpendingCoachRequest, 'daily_limit' | 'today'>, sample: Omit<TestEntry, 'writtenBy'>, detail = ''
  ) => {
    const answer = await ask({ ...request, today: date, preview: true });
    if (!answer?.title || !answer.body) {
      return { entry: { ...sample, writtenBy: 'rules' as const }, note: `Câu mẫu, vì AI chưa trả lời hoặc chưa đủ dữ liệu.${detail}` };
    }
    const skipped = answer.decision === 'skip' ? ' Với dữ liệu hiện tại, ngày thường sẽ không nhắc.' : '';
    return { entry: { ...sample, title: answer.title, body: answer.body, writtenBy: 'ai' as const }, note: `AI viết từ dữ liệu của bạn.${skipped}${detail}` };
  };

  if (test === 'large_transaction') {
    const threshold = largeAmountThreshold(transactions, date);
    return {
      entry: {
        kind: 'large_transaction', title: 'Khoản chi lớn hơn thường ngày', writtenBy: 'rules', route: '/transactions',
        body: 'CARENTA vừa bắt được một khoản lớn hơn hẳn các khoản bạn hay chi. Kiểm tra lại nhé.',
      },
      note: threshold === null
        ? 'Câu mẫu. Cần ít nhất 5 khoản chi để biết thế nào là lớn với bạn.'
        : `Câu mẫu. Với bạn, khoản từ ${threshold.toLocaleString('vi-VN')}đ là lớn.`,
    };
  }
  if (test === 'over_budget') {
    return { entry: { ...overBudgetText(), kind: 'over_budget', route: '/reports', writtenBy: 'rules' }, note: 'Câu mẫu, giống lúc bạn vượt hạn mức ngày.' };
  }
  if (test === 'scheduled') {
    return {
      entry: { kind: 'day_review', title: 'Thông báo hẹn giờ hoạt động tốt', body: 'Thông báo này đến cả khi bạn đã đóng CARENTA.', route: '/capture/manual', writtenBy: 'rules' },
      note: 'Đóng ứng dụng rồi chờ khoảng 1 phút.',
    };
  }
  if (test === 'meal') {
    const window = enabled[0] ?? windows.find(({ meal }) => meal === 'lunch')!;
    const label = MEAL_LABELS[window.meal].toLowerCase();
    return withAi(
      { kind: 'meal_check', meal: window.meal, meal_windows: windowsOf(enabled.length > 0 ? enabled : [window]) },
      { kind: 'meal', title: `Bạn chưa ghi ${label}`, body: `Đã qua giờ ${label} thường ngày. Nếu đã ăn, ghi lại cho khỏi quên nhé.`, route: '/capture/manual' }
    );
  }
  if (test === 'day_review') {
    const sample = reviewDay(transactions, date, windows) ?? { title: 'Hôm nay có vẻ còn thiếu khoản chi', body: 'Mở CARENTA kiểm tra lại nhé.' };
    return withAi({ kind: 'day_review', meal_windows: windowsOf(enabled) }, { kind: 'day_review', ...sample, route: '/capture/manual' });
  }
  if (test === 'app_usage') {
    const real = (await isAppUsageGranted().catch(() => false)) ? await getAppUsage(USAGE_DAYS).catch(() => []) : [];
    return withAi(
      { kind: 'app_usage', usage: real.length > 0 ? real : SAMPLE_USAGE },
      { kind: 'app_usage', title: 'Tuần này bạn chơi game khá nhiều', body: 'Tiền chi cho game cũng tăng. Thử đặt giới hạn cho tuần sau nhé.', route: '/reports' },
      real.length > 0 ? '' : ' Thời gian dùng app là số liệu mẫu, vì chưa có quyền đọc.'
    );
  }
  const period: DigestPeriod = test === 'digest_week' ? 'week' : test === 'digest_month' ? 'month' : 'year';
  return withAi({ kind: 'digest', period }, { kind: 'digest', ...genericDigest(period), route: '/reports' });
}
