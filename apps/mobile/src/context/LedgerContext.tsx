import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { GoalResponse, TransactionResponse } from '../api/contracts';
import { isApiError } from '../api/errors';
import { useOptionalAuth } from '../auth/AuthContext';
import {
  buildDailyExpenseSummary,
  DAILY_BUDGET_LIMIT,
  deriveMonthlyBudgetSummary,
  generateMonthSummaries,
  INITIAL_AVAILABLE_BALANCE,
  INITIAL_TRANSACTIONS,
} from '../fixtures/initialLedger';
import {
  calculateOnboardingBudgetPreview,
  type OnboardingProfile,
} from '../onboarding/financialOnboarding';
import {
  getCachedTxTimeOverride,
  loadTxTimeOverridesWithStatus,
  removeTxTimeOverride,
  setTxTimeOverride,
} from '../ledger/txTimeStore';
import { todayInVietnam } from '../savings/goal';
import {
  AiExpenseDraft,
  formatVietnamTimeFromTimestamp,
  resolveDraftNote,
  validateAiDraft,
} from '../types/aiDraft';
import {
  CATEGORIES,
  CategoryId,
  DailyExpenseSummary,
  formatVND,
  MonthlyBudgetSummary,
  parseIsoDate,
  Transaction,
} from '../types/transaction';

export type ApplyOnboardingProfileResult =
  | { readonly ok: true; readonly persistedToApi: boolean }
  | { readonly ok: false; readonly error: string };

function computeNetCashDelta(transactions: readonly Transaction[]): number {
  return transactions.reduce(
    (sum, tx) => sum + (tx.kind === 'income' ? tx.amount : -tx.amount),
    0
  );
}

export type ConfirmAiDraftResult =
  | { ok: true; deduplicated: boolean }
  | { ok: false; error: string; requiresLargeAmountConfirmation?: boolean };

export type AiDraftPersistFn = (
  draft: AiExpenseDraft,
  idempotencyKey: string
) => Promise<void> | void;

export type DeleteTransactionResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: string };

interface LedgerDataContextType {
  availableBalance: number;
  isBalanceVisible: boolean;
  toggleBalanceVisibility: () => void;
  selectedDate: string;
  setSelectedDate: (date: string) => void;
  activeYear: number;
  activeMonth: number;
  setActiveYearMonth: (year: number, month: number) => void;
  transactions: Transaction[];
  historyTransactions: Transaction[];
  addTransaction: (tx: Omit<Transaction, 'id' | 'createdAt'>) => void;
  addConfirmedExpense: (tx: TransactionResponse, overrides?: { time?: string }) => void;
  deleteTransaction: (id: string) => Promise<DeleteTransactionResult>;
  monthlySummary: MonthlyBudgetSummary;
  dailySummaries: Record<string, DailyExpenseSummary>;
  getSummaryForDate: (date: string) => DailyExpenseSummary;
  dailyBudgetLimit: number;
  remainingTodayBudget: number;
  onboardingProfile: OnboardingProfile | null;
  applyOnboardingProfile: (
    profile: OnboardingProfile,
    today?: string
  ) => Promise<ApplyOnboardingProfileResult>;
}

export interface ManualEntryPrefill {
  amount: string;
  categoryId: CategoryId;
  note: string;
  date: string;
}

interface LedgerUIContextType {
  isDaySheetOpen: boolean;
  openDaySheet: (date?: string) => void;
  closeDaySheet: () => void;
  isManualEntryOpen: boolean;
  openManualEntry: (prefill?: ManualEntryPrefill) => void;
  closeManualEntry: () => void;
  pendingAiDraft: AiExpenseDraft | null;
  isAiConfirmationOpen: boolean;
  openAiConfirmation: (draft: AiExpenseDraft) => void;
  updatePendingAiDraft: (draft: AiExpenseDraft) => void;
  closeAiConfirmation: () => void;
  confirmAiDraft: (
    draft?: AiExpenseDraft,
    options?: { persist?: AiDraftPersistFn; confirmLargeAmount?: boolean }
  ) => Promise<ConfirmAiDraftResult>;
  toastMessage: string | null;
  showSuccessToast: (message: string) => void;
  dismissToast: () => void;
  manualEntryPrefill: ManualEntryPrefill | null;
  setManualEntryPrefill: (value: ManualEntryPrefill | null) => void;
}

export type LedgerContextType = LedgerDataContextType & LedgerUIContextType;

const LedgerDataContext = createContext<LedgerDataContextType | undefined>(undefined);
const LedgerUIContext = createContext<LedgerUIContextType | undefined>(undefined);

const CATEGORY_NAME_MAP: Record<string, CategoryId> = Object.fromEntries(
  Object.values(CATEGORIES).map((cat) => [cat.name.toLowerCase(), cat.id])
);

export function resolveCategoryId(raw: string): CategoryId {
  const trimmed = raw.trim();
  if (Object.hasOwn(CATEGORIES, trimmed)) {
    return trimmed as CategoryId;
  }
  const normalized = trimmed.toLowerCase();
  return Object.hasOwn(CATEGORY_NAME_MAP, normalized) ? CATEGORY_NAME_MAP[normalized] : 'other';
}

export function mapApiTransactionToLocal(
  tx: TransactionResponse,
  timeOverride?: string
): Transaction {
  const categoryId = resolveCategoryId(tx.category);
  const resolvedOverride = timeOverride ?? getCachedTxTimeOverride(tx.id);
  const time =
    resolvedOverride ??
    new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Ho_Chi_Minh',
    }).format(new Date(tx.created_at));
  return {
    id: tx.id,
    amount: tx.amount,
    kind: tx.kind,
    categoryId,
    date: tx.date,
    note: tx.note ?? CATEGORIES[categoryId].name,
    time,
    createdAt: tx.created_at,
  };
}

export interface LedgerProviderProps {
  children: React.ReactNode;
  initialDate?: string;
  initialTransactions?: Transaction[];
}

export function LedgerProvider({
  children,
  initialDate,
  initialTransactions,
}: LedgerProviderProps) {
  const auth = useOptionalAuth();
  const defaultDate = initialDate ?? todayInVietnam();
  const parsedDefault = parseIsoDate(defaultDate);
  const [isBalanceVisible, setIsBalanceVisible] = useState<boolean>(true);
  const [selectedDate, setSelectedDate] = useState<string>(defaultDate);
  const [activeYear, setActiveYear] = useState<number>(parsedDefault.year);
  const [activeMonth, setActiveMonth] = useState<number>(parsedDefault.month);
  const [{ transactions: allTransactions, balanceBeforeRecordedExpenses }, setLedger] = useState(() => {
    const seedTransactions =
      initialTransactions ?? (auth?.isApiConfigured ? [] : INITIAL_TRANSACTIONS);
    return {
      transactions: seedTransactions,
      balanceBeforeRecordedExpenses:
        INITIAL_AVAILABLE_BALANCE - computeNetCashDelta(seedTransactions),
    };
  });
  const transactions = useMemo(
    () => allTransactions.filter((tx) => tx.kind !== 'income'),
    [allTransactions]
  );
  const [dailyBudgetLimit, setDailyBudgetLimit] = useState<number>(DAILY_BUDGET_LIMIT);
  const [onboardingProfile, setOnboardingProfile] = useState<OnboardingProfile | null>(null);
  const [isDaySheetOpen, setIsDaySheetOpen] = useState<boolean>(false);
  const [isManualEntryOpen, setIsManualEntryOpen] = useState<boolean>(false);
  const [pendingAiDraft, setPendingAiDraft] = useState<AiExpenseDraft | null>(null);
  const [isAiConfirmationOpen, setIsAiConfirmationOpen] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const confirmedDraftIdsRef = useRef<Set<string>>(new Set());
  const inFlightConfirmPromisesRef = useRef<Map<string, Promise<ConfirmAiDraftResult>>>(
    new Map()
  );
  const draftIdempotencyKeysRef = useRef<Map<string, string>>(new Map());
  const ledgerMutationSeqRef = useRef(0);
  const appliedLedgerRevisionRef = useRef<number | null>(null);
  const sessionEpochRef = useRef(0);
  const hydrationPublishSeqRef = useRef(0);
  const profileWriteGenRef = useRef(0);
  const deleteRefreshTokenRef = useRef(0);
  const isMountedRef = useRef(true);
  const deleteRefreshTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  const isApiSessionReady = Boolean(
    auth?.isApiConfigured && (auth.status === 'authenticated' || auth.status === 'local_dev')
  );

  useEffect(() => {
    isMountedRef.current = true;
    const timers = deleteRefreshTimersRef.current;
    return () => {
      isMountedRef.current = false;
      for (const timer of timers) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const reconcileBalance = useCallback((cash: number) => {
    setLedger((previous) => ({
      ...previous,
      balanceBeforeRecordedExpenses: cash - computeNetCashDelta(previous.transactions),
    }));
  }, []);

  const applyGoalProfile = useCallback(
    (activeGoal: GoalResponse, cash: number, unpaidCommitments: number) => {
      // BudgetSummaryResponse exposes aggregate `unpaid_commitments` only until an
      // itemized commitments endpoint exists; keep existing itemized entries when
      // their sum still matches the server total so re-entering onboarding preserves them.
      setOnboardingProfile((prev) => {
        const prevCommitmentsTotal = (prev?.commitments ?? []).reduce(
          (sum, item) => sum + item.amountVnd,
          0
        );
        const commitments =
          prev && prev.commitments.length > 0 && prevCommitmentsTotal === unpaidCommitments
            ? prev.commitments
            : unpaidCommitments > 0
              ? [
                  {
                    id: 'server-commitments',
                    title: 'Khoản cố định đã lưu',
                    amountVnd: unpaidCommitments,
                    dueDay: 1,
                  },
                ]
              : [];

        return {
          monthlyAllowanceVnd: cash,
          commitments,
          goal: {
            title: activeGoal.title,
            targetVnd: activeGoal.target_amount,
            deadline: activeGoal.deadline,
            initialSavedVnd: activeGoal.allocated_amount,
          },
          completedAt: activeGoal.created_at,
        };
      });
    },
    []
  );

  // Hydrate persisted budget & active goal from FastAPI on mount/session change (ADR-0001)
  useEffect(() => {
    if (!isApiSessionReady || !auth) {
      return;
    }

    appliedLedgerRevisionRef.current = null;
    sessionEpochRef.current += 1;
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let goalRetryTimer: ReturnType<typeof setTimeout> | null = null;
    let txTimeRetryTimer: ReturnType<typeof setTimeout> | null = null;
    let scheduledRetries = 0;
    let goalRetryScheduled = false;
    let txTimeRetryScheduled = false;
    const initialSeq = ledgerMutationSeqRef.current;

    const scheduleGoalRetry = (attempt: number, startProfileWriteGen: number) => {
      if (
        cancelled ||
        attempt >= 5 ||
        goalRetryTimer !== null ||
        profileWriteGenRef.current !== startProfileWriteGen
      ) {
        return;
      }
      goalRetryTimer = setTimeout(() => {
        goalRetryTimer = null;
        if (!cancelled && profileWriteGenRef.current === startProfileWriteGen) {
          void retryGoalOnly(attempt, startProfileWriteGen);
        }
      }, 250);
    };

    const retryGoalOnly = async (
      attempt: number,
      startProfileWriteGen: number
    ): Promise<void> => {
      if (
        cancelled ||
        profileWriteGenRef.current !== startProfileWriteGen ||
        typeof auth.apiClient.getActiveGoal !== 'function'
      ) {
        return;
      }
      let goalAbsentRevision: number | undefined;
      let goalTransientFailure = false;
      try {
        const [goalResult, summaryResult] = await Promise.all([
          auth.apiClient
            .getActiveGoal(undefined, { allowOfflineFallback: false })
            .catch((err) => {
              if (isApiError(err) && (err.status === 404 || err.code === 'NOT_FOUND')) {
                goalAbsentRevision = err.ledgerRevision;
              } else if (isApiError(err) && err.retryable) {
                goalTransientFailure = true;
              }
              return null;
            }),
          auth.apiClient.getBudgetSummary(undefined, { allowOfflineFallback: false }),
        ]);
        if (cancelled || profileWriteGenRef.current !== startProfileWriteGen) {
          return;
        }
        if (goalTransientFailure) {
          scheduleGoalRetry(attempt + 1, startProfileWriteGen);
          return;
        }
        const summaryRev = summaryResult.ledgerRevision;
        const goalRev = goalResult?.ledgerRevision ?? goalAbsentRevision;
        if (summaryRev !== undefined && goalRev !== undefined && summaryRev !== goalRev) {
          scheduleGoalRetry(attempt + 1, startProfileWriteGen);
          return;
        }
        if (
          goalRev !== undefined &&
          appliedLedgerRevisionRef.current !== null &&
          goalRev < appliedLedgerRevisionRef.current
        ) {
          scheduleGoalRetry(attempt + 1, startProfileWriteGen);
          return;
        }
        if (goalResult) {
          applyGoalProfile(
            goalResult.data,
            summaryResult.data.cash,
            summaryResult.data.unpaid_commitments
          );
        }
      } catch (err) {
        if (
          !cancelled &&
          profileWriteGenRef.current === startProfileWriteGen &&
          (!isApiError(err) || err.retryable)
        ) {
          scheduleGoalRetry(attempt + 1, startProfileWriteGen);
        }
      }
    };

    const scheduleTxTimeRetry = (attempt: number) => {
      if (cancelled || attempt >= 5 || txTimeRetryTimer !== null) {
        return;
      }
      txTimeRetryTimer = setTimeout(() => {
        txTimeRetryTimer = null;
        if (!cancelled) {
          void retryTxTimeLoad(attempt);
        }
      }, 250);
    };

    const retryTxTimeLoad = async (attempt: number): Promise<void> => {
      if (cancelled) {
        return;
      }
      try {
        const nextLoad = await loadTxTimeOverridesWithStatus();
        if (cancelled) {
          return;
        }
        if (nextLoad.ok) {
          setLedger((previous) => {
            let changed = false;
            const nextTransactions = previous.transactions.map((tx) => {
              if (!Object.hasOwn(nextLoad.overrides, tx.id)) {
                return tx;
              }
              const targetTime = nextLoad.overrides[tx.id];
              if (tx.time === targetTime) {
                return tx;
              }
              changed = true;
              return { ...tx, time: targetTime };
            });
            return changed ? { ...previous, transactions: nextTransactions } : previous;
          });
        } else {
          scheduleTxTimeRetry(attempt + 1);
        }
      } catch {
        scheduleTxTimeRetry(attempt + 1);
      }
    };

    const hydrateFromApi = async (): Promise<void> => {
      let completed = false;
      let sawMismatchOrInterruption = false;
      let shouldScheduleRetry = false;
      try {
        const timeLoad = await loadTxTimeOverridesWithStatus().catch(() => ({
          ok: false,
          overrides: {} as Record<string, string>,
        }));
        if (cancelled) {
          return;
        }
        if (!timeLoad.ok && !txTimeRetryScheduled) {
          txTimeRetryScheduled = true;
          scheduleTxTimeRetry(0);
        }
        const persistedTimeOverrides = timeLoad.overrides;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const startSeq = ledgerMutationSeqRef.current;
          const allowOfflineFallback =
            attempt === 0 && scheduledRetries === 0 && startSeq === initialSeq;
          let txListFailed = false;
          let goalAbsentRevision: number | undefined;
          let goalReadFailed = false;
          const [summaryResult, goalResult, txListResult] = await Promise.all([
            auth.apiClient.getBudgetSummary(undefined, { allowOfflineFallback }),
            typeof auth.apiClient.getActiveGoal === 'function'
              ? auth.apiClient
                  .getActiveGoal(undefined, { allowOfflineFallback })
                  .catch((err) => {
                    if (isApiError(err) && (err.status === 404 || err.code === 'NOT_FOUND')) {
                      goalAbsentRevision = err.ledgerRevision;
                    } else if (isApiError(err) && err.retryable) {
                      goalReadFailed = true;
                    }
                    return null;
                  })
              : Promise.resolve(null),
            typeof auth.apiClient.listTransactions === 'function'
              ? auth.apiClient
                  .listTransactions(undefined, { allowOfflineFallback })
                  .catch(() => {
                    txListFailed = true;
                    return null;
                  })
              : Promise.resolve(null),
          ]);

          if (cancelled) {
            return;
          }

          if (ledgerMutationSeqRef.current !== startSeq) {
            sawMismatchOrInterruption = true;
            continue;
          }

          const summaryRev = summaryResult.ledgerRevision;
          const txRev = txListResult?.ledgerRevision;
          const goalRev = goalResult?.ledgerRevision ?? goalAbsentRevision;
          if (
            (summaryRev !== undefined && txRev !== undefined && summaryRev !== txRev) ||
            (summaryRev !== undefined && goalRev !== undefined && summaryRev !== goalRev) ||
            (txRev !== undefined && goalRev !== undefined && txRev !== goalRev)
          ) {
            sawMismatchOrInterruption = true;
            continue;
          }

          const snapshotRev = summaryRev ?? txRev ?? goalRev;
          if (
            snapshotRev !== undefined &&
            appliedLedgerRevisionRef.current !== null &&
            snapshotRev < appliedLedgerRevisionRef.current
          ) {
            sawMismatchOrInterruption = true;
            continue;
          }

          if (txListFailed) {
            if (attempt < 2) {
              sawMismatchOrInterruption = true;
              continue;
            }
            shouldScheduleRetry = true;
            break;
          }

          const summary = summaryResult.data;
          const mappedTransactions = txListResult
            ? txListResult.data.items.map((item) =>
                mapApiTransactionToLocal(
                  item,
                  Object.hasOwn(persistedTimeOverrides, item.id)
                    ? persistedTimeOverrides[item.id]
                    : undefined
                )
              )
            : null;

          if (mappedTransactions !== null) {
            ledgerMutationSeqRef.current += 1;
            hydrationPublishSeqRef.current += 1;
            if (snapshotRev !== undefined) {
              appliedLedgerRevisionRef.current = snapshotRev;
            }
            setLedger({
              transactions: mappedTransactions,
              balanceBeforeRecordedExpenses:
                summary.cash - computeNetCashDelta(mappedTransactions),
            });
            setDailyBudgetLimit(Math.max(0, summary.daily_budget));
          }

          const hasServerState =
            summary.cash !== 0 ||
            summary.unpaid_commitments !== 0 ||
            summary.savings_reserved !== 0 ||
            summary.total_income !== 0 ||
            summary.total_expense !== 0 ||
            goalResult !== null ||
            (mappedTransactions !== null && mappedTransactions.length > 0);

          if (goalReadFailed && !goalRetryScheduled) {
            goalRetryScheduled = true;
            scheduleGoalRetry(0, profileWriteGenRef.current);
          }

          if (!hasServerState) {
            completed = true;
            return;
          }

          if (mappedTransactions === null) {
            ledgerMutationSeqRef.current += 1;
            hydrationPublishSeqRef.current += 1;
            if (snapshotRev !== undefined) {
              appliedLedgerRevisionRef.current = snapshotRev;
            }
            reconcileBalance(summary.cash);
            setDailyBudgetLimit(Math.max(0, summary.daily_budget));
          }

          if (goalResult) {
            applyGoalProfile(
              goalResult.data,
              summary.cash,
              summary.unpaid_commitments
            );
          }
          completed = true;
          break;
        }
        if (!cancelled && !completed && (sawMismatchOrInterruption || shouldScheduleRetry) && scheduledRetries < 5) {
          scheduledRetries += 1;
          retryTimer = setTimeout(() => {
            retryTimer = null;
            if (!cancelled) {
              void hydrateFromApi();
            }
          }, 250);
        }
      } catch (err) {
        if (
          !cancelled &&
          !completed &&
          scheduledRetries < 5 &&
          (sawMismatchOrInterruption || (isApiError(err) && err.retryable))
        ) {
          scheduledRetries += 1;
          retryTimer = setTimeout(() => {
            retryTimer = null;
            if (!cancelled) {
              void hydrateFromApi();
            }
          }, 250);
        }
      }
    };

    void hydrateFromApi();

    const deleteTimers = deleteRefreshTimersRef.current;
    return () => {
      cancelled = true;
      sessionEpochRef.current += 1;
      ledgerMutationSeqRef.current += 1;
      for (const timer of deleteTimers) {
        clearTimeout(timer);
      }
      deleteTimers.clear();
      if (retryTimer !== null) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      if (goalRetryTimer !== null) {
        clearTimeout(goalRetryTimer);
        goalRetryTimer = null;
      }
      if (txTimeRetryTimer !== null) {
        clearTimeout(txTimeRetryTimer);
        txTimeRetryTimer = null;
      }
    };
  }, [applyGoalProfile, auth, isApiSessionReady, reconcileBalance]);

  const toggleBalanceVisibility = useCallback(() => {
    setIsBalanceVisible((prev) => !prev);
  }, []);

  const openDaySheet = useCallback((date?: string) => {
    if (date) {
      setSelectedDate(date);
    }
    setIsDaySheetOpen(true);
  }, []);

  const closeDaySheet = useCallback(() => {
    setIsDaySheetOpen(false);
  }, []);

  const [manualEntryPrefill, setManualEntryPrefill] = useState<ManualEntryPrefill | null>(null);

  const openManualEntry = useCallback((prefill?: ManualEntryPrefill) => {
    setManualEntryPrefill(prefill ?? null);
    setIsManualEntryOpen(true);
  }, []);

  const closeManualEntry = useCallback(() => {
    setManualEntryPrefill(null);
    setIsManualEntryOpen(false);
  }, []);

  const openAiConfirmation = useCallback((draft: AiExpenseDraft) => {
    setPendingAiDraft(draft);
    setIsAiConfirmationOpen(true);
  }, []);

  const updatePendingAiDraft = useCallback((draft: AiExpenseDraft) => {
    setPendingAiDraft(draft);
  }, []);

  const closeAiConfirmation = useCallback(() => {
    setIsAiConfirmationOpen(false);
    setPendingAiDraft(null);
  }, []);

  const showSuccessToast = useCallback((message: string) => {
    setToastMessage(message);
  }, []);

  const dismissToast = useCallback(() => {
    setToastMessage(null);
  }, []);

  const setActiveYearMonth = useCallback((year: number, month: number) => {
    setActiveYear(year);
    setActiveMonth(month);
  }, []);

  const addTransaction = useCallback(
    (txData: Omit<Transaction, 'id' | 'createdAt'>) => {
      const newTx: Transaction = {
        ...txData,
        id: `tx-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        createdAt: new Date().toISOString(),
      };

      ledgerMutationSeqRef.current += 1;
      setLedger((previous) => ({ ...previous, transactions: [newTx, ...previous.transactions] }));
    },
    []
  );

  const applyOnboardingProfile = useCallback(
    async (
      profile: OnboardingProfile,
      today?: string
    ): Promise<ApplyOnboardingProfileResult> => {
      const effectiveToday = today ?? todayInVietnam();
      const preview = calculateOnboardingBudgetPreview({
        monthlyAllowanceVnd: profile.monthlyAllowanceVnd,
        commitments: profile.commitments,
        goal: profile.goal,
        today: effectiveToday,
      });

      // ADR-0001: When FastAPI is configured, financial writes must persist through FastAPI first
      // and require an active authenticated/local_dev session (never write while signed_out/restoring).
      if (auth?.isApiConfigured) {
        if (!isApiSessionReady) {
          return {
            ok: false,
            error: 'Phiên đăng nhập chưa sẵn sàng. Vui lòng đăng nhập lại trước khi lưu thiết lập.',
          };
        }

        let budgetPersisted = false;
        try {
          await auth.apiClient.configureBudget({
            opening_balance: profile.monthlyAllowanceVnd,
            unpaid_commitments: preview.totalCommitmentsVnd,
            savings_reserved: preview.periodSavingsReserveVnd,
          });
          budgetPersisted = true;

          const goalPayload = {
            title: profile.goal.title,
            target_amount: profile.goal.targetVnd,
            deadline: profile.goal.deadline,
          };

          let savedGoal;
          try {
            savedGoal = await auth.apiClient.createGoal(goalPayload, effectiveToday);
          } catch (goalErr) {
            if (isApiError(goalErr) && (goalErr.status === 409 || goalErr.code === 'CONFLICT')) {
              savedGoal = await auth.apiClient.updateActiveGoal(goalPayload, effectiveToday);
            } else {
              throw goalErr;
            }
          }

          const allocationDelta = Math.max(
            0,
            Math.trunc(profile.goal.initialSavedVnd) - savedGoal.allocated_amount
          );
          if (allocationDelta > 0) {
            await auth.apiClient.allocateToActiveGoal(
              { amount: allocationDelta },
              effectiveToday
            );
          }

          let authoritativeBalance = profile.monthlyAllowanceVnd;
          let authoritativeDailyLimit = Math.max(0, preview.dailyAllowanceVnd);
          try {
            const summaryResult = await auth.apiClient.getBudgetSummary(
              { today: effectiveToday },
              { allowOfflineFallback: false }
            );
            authoritativeBalance = summaryResult.data.cash;
            authoritativeDailyLimit = Math.max(0, summaryResult.data.daily_budget);
          } catch {
            // Fall back to deterministic preview if immediate post-write summary read fails
          }

          profileWriteGenRef.current += 1;
          setOnboardingProfile(profile);
          ledgerMutationSeqRef.current += 1;
          reconcileBalance(authoritativeBalance);
          setDailyBudgetLimit(authoritativeDailyLimit);
          return { ok: true, persistedToApi: true };
        } catch (error) {
          // If step 1 (configureBudget) already committed on the server before a later step
          // failed, re-hydrate /budget/summary so local ledger state stays aligned with the server.
          if (budgetPersisted) {
            try {
              const summaryResult = await auth.apiClient.getBudgetSummary(
                { today: effectiveToday },
                { allowOfflineFallback: false }
              );
              ledgerMutationSeqRef.current += 1;
              reconcileBalance(summaryResult.data.cash);
              setDailyBudgetLimit(Math.max(0, summaryResult.data.daily_budget));
            } catch {
              // Keep best-effort state if reconciliation read also fails
            }
          }

          const baseMessage = isApiError(error)
            ? error.userMessage
            : error instanceof Error && error.message
              ? error.message
              : 'Không thể lưu thiết lập tài chính lên máy chủ. Vui lòng thử lại.';
          const message = budgetPersisted
            ? `Đã lưu ngân sách nhưng chưa lưu được mục tiêu: ${baseMessage}`
            : baseMessage;
          return { ok: false, error: message };
        }
      }

      // Local demo mode fallback when no API backend is configured
      profileWriteGenRef.current += 1;
      setOnboardingProfile(profile);
      reconcileBalance(profile.monthlyAllowanceVnd);
      setDailyBudgetLimit(Math.max(0, preview.dailyAllowanceVnd));
      return { ok: true, persistedToApi: false };
    },
    [auth, isApiSessionReady, reconcileBalance]
  );

  const addConfirmedExpense = useCallback(
    (tx: TransactionResponse, overrides?: { time?: string }) => {
      if (overrides?.time) {
        setTxTimeOverride(tx.id, overrides.time);
      }
      const entry = mapApiTransactionToLocal(tx, overrides?.time);
      ledgerMutationSeqRef.current += 1;
      setLedger((previous) => {
        const existingIndex = previous.transactions.findIndex((item) => item.id === tx.id);
        if (existingIndex >= 0) {
          if (!overrides?.time || previous.transactions[existingIndex].time === entry.time) {
            return previous;
          }
          const updatedTransactions = [...previous.transactions];
          updatedTransactions[existingIndex] = {
            ...updatedTransactions[existingIndex],
            time: entry.time,
          };
          return { ...previous, transactions: updatedTransactions };
        }
        return { ...previous, transactions: [entry, ...previous.transactions] };
      });
    },
    []
  );

  const confirmAiDraft = useCallback(
    async (
      draftOverride?: AiExpenseDraft,
      options?: { persist?: AiDraftPersistFn; confirmLargeAmount?: boolean }
    ): Promise<ConfirmAiDraftResult> => {
      const targetDraft = draftOverride ?? pendingAiDraft;
      if (!targetDraft) {
        return { ok: false, error: 'Không tìm thấy bản nháp giao dịch để xác nhận.' };
      }

      const validation = validateAiDraft(targetDraft);
      if (!validation.isValid || targetDraft.amount === null || !targetDraft.categoryId) {
        return { ok: false, error: 'Vui lòng bổ sung đầy đủ số tiền và danh mục trước khi xác nhận.' };
      }

      // Single deduplication gate executed before any persistence side effect
      if (confirmedDraftIdsRef.current.has(targetDraft.draftId)) {
        setIsAiConfirmationOpen(false);
        setPendingAiDraft(null);
        return { ok: true, deduplicated: true };
      }

      const existingInFlight = inFlightConfirmPromisesRef.current.get(targetDraft.draftId);
      if (existingInFlight) {
        const settled = await existingInFlight;
        return settled.ok ? { ok: true, deduplicated: true } : settled;
      }

      let idempotencyKey = draftIdempotencyKeysRef.current.get(targetDraft.draftId);
      if (!idempotencyKey) {
        idempotencyKey = `ai-draft-${targetDraft.draftId}`;
        draftIdempotencyKeysRef.current.set(targetDraft.draftId, idempotencyKey);
      }

      const validatedAmount = targetDraft.amount;
      const validatedCategoryId = targetDraft.categoryId;
      const resolvedNote = resolveDraftNote(targetDraft);
      const activeKey = idempotencyKey;

      const confirmPromise = Promise.resolve().then(async (): Promise<ConfirmAiDraftResult> => {
        try {
          let createdTx: TransactionResponse | null = null;
          if (options?.persist) {
            await options.persist(targetDraft, activeKey);
          } else if (auth?.isApiConfigured) {
            createdTx = await auth.apiClient.createTransaction({
              amount: validatedAmount,
              kind: 'expense',
              category: validatedCategoryId,
              date: targetDraft.date,
              note: resolvedNote,
              idempotency_key: activeKey,
              ...(options?.confirmLargeAmount ? { confirm_large_amount: true } : {}),
            });
          }

          confirmedDraftIdsRef.current.add(targetDraft.draftId);
          draftIdempotencyKeysRef.current.delete(targetDraft.draftId);
          const txTime =
            targetDraft.time ??
            formatVietnamTimeFromTimestamp(new Date().toISOString()) ??
            '00:00';

          if (createdTx?.id) {
            addConfirmedExpense(
              createdTx,
              targetDraft.time ? { time: targetDraft.time } : undefined
            );
          } else {
            addTransaction({
              amount: validatedAmount,
              categoryId: validatedCategoryId,
              note: resolvedNote,
              date: targetDraft.date,
              time: txTime,
            });
          }

          setIsAiConfirmationOpen(false);
          setPendingAiDraft(null);
          setToastMessage(`Đã lưu khoản chi ${formatVND(validatedAmount)} vào sổ chi tiêu`);
          return { ok: true, deduplicated: false };
        } catch (error) {
          // Retain pending draft & stable idempotency key so the user can retry safely
          const requiresLargeAmountConfirmation =
            isApiError(error) && error.code === 'LARGE_AMOUNT_CONFIRMATION_REQUIRED';
          const message = isApiError(error)
            ? error.userMessage
            : error instanceof Error && error.message
              ? error.message
              : 'Không thể lưu giao dịch. Vui lòng thử lại.';
          return {
            ok: false,
            error: message,
            ...(requiresLargeAmountConfirmation
              ? { requiresLargeAmountConfirmation: true }
              : {}),
          };
        }
      });

      inFlightConfirmPromisesRef.current.set(targetDraft.draftId, confirmPromise);
      try {
        return await confirmPromise;
      } finally {
        inFlightConfirmPromisesRef.current.delete(targetDraft.draftId);
      }
    },
    [pendingAiDraft, addConfirmedExpense, addTransaction, auth]
  );

  const deleteTransaction = useCallback(
    async (id: string): Promise<DeleteTransactionResult> => {
      if (auth?.isApiConfigured) {
        if (!isApiSessionReady) {
          return {
            ok: false,
            error: 'Phiên đăng nhập chưa sẵn sàng. Vui lòng đăng nhập lại trước khi xóa giao dịch.',
          };
        }
        try {
          await auth.apiClient.deleteTransaction(id);
        } catch (error) {
          const isAlreadyAbsent =
            isApiError(error) && (error.code === 'NOT_FOUND' || error.status === 404);
          if (!isAlreadyAbsent) {
            const message = isApiError(error)
              ? error.userMessage
              : error instanceof Error && error.message
                ? error.message
                : 'Không thể xóa giao dịch. Vui lòng thử lại.';
            return { ok: false, error: message };
          }
        }
      }

      removeTxTimeOverride(id);
      ledgerMutationSeqRef.current += 1;
      setLedger((previous) => ({
        ...previous,
        transactions: previous.transactions.filter((tx) => tx.id !== id),
      }));
      setToastMessage('Đã xóa giao dịch');

      if (
        auth?.isApiConfigured &&
        isApiSessionReady &&
        typeof auth.apiClient.getBudgetSummary === 'function'
      ) {
        const startSessionEpoch = sessionEpochRef.current;
        const token = ++deleteRefreshTokenRef.current;
        const canFetchHistory = typeof auth.apiClient.listTransactions === 'function';
        const MAX_DELETE_REFRESH_RETRIES = 4;

        const isRefreshActive = (): boolean =>
          isMountedRef.current &&
          sessionEpochRef.current === startSessionEpoch &&
          deleteRefreshTokenRef.current === token;

        const scheduleDeleteRetry = (nextAttempt: number) => {
          if (!isRefreshActive()) {
            return;
          }
          const timer = setTimeout(() => {
            deleteRefreshTimersRef.current.delete(timer);
            void runDeleteRefresh(nextAttempt);
          }, 250);
          deleteRefreshTimersRef.current.add(timer);
        };

        const runDeleteRefresh = async (attempt: number): Promise<void> => {
          if (!isRefreshActive()) {
            return;
          }
          const activeSeq = ledgerMutationSeqRef.current;
          const activeHydrationSeq = hydrationPublishSeqRef.current;
          try {
            const [summaryResult, txListResult] = await Promise.all([
              auth.apiClient.getBudgetSummary(undefined, { allowOfflineFallback: false }),
              canFetchHistory
                ? auth.apiClient
                    .listTransactions(undefined, { allowOfflineFallback: false })
                    .catch(() => null)
                : Promise.resolve(null),
            ]);
            if (!isRefreshActive()) {
              return;
            }
            if (
              ledgerMutationSeqRef.current !== activeSeq ||
              hydrationPublishSeqRef.current !== activeHydrationSeq
            ) {
              if (attempt < MAX_DELETE_REFRESH_RETRIES) {
                scheduleDeleteRetry(attempt + 1);
              }
              return;
            }
            const summaryRev = summaryResult.ledgerRevision;
            const txRev = txListResult?.ledgerRevision;
            const effectiveRev = summaryRev ?? txRev;
            if (
              effectiveRev !== undefined &&
              appliedLedgerRevisionRef.current !== null &&
              effectiveRev < appliedLedgerRevisionRef.current
            ) {
              return;
            }

            if (!canFetchHistory) {
              if (effectiveRev !== undefined) {
                appliedLedgerRevisionRef.current = effectiveRev;
              }
              setDailyBudgetLimit(Math.max(0, summaryResult.data.daily_budget));
              reconcileBalance(summaryResult.data.cash);
              return;
            }

            const coherentList =
              txListResult !== null &&
              !txListResult.data.items.some((item) => item.id === id) &&
              (summaryRev === undefined || txRev === undefined || summaryRev === txRev);
            if (coherentList) {
              if (effectiveRev !== undefined) {
                appliedLedgerRevisionRef.current = effectiveRev;
              }
              const mappedAll = txListResult.data.items.map((item) =>
                mapApiTransactionToLocal(item)
              );
              setLedger({
                transactions: mappedAll,
                balanceBeforeRecordedExpenses:
                  summaryResult.data.cash - computeNetCashDelta(mappedAll),
              });
              setDailyBudgetLimit(Math.max(0, summaryResult.data.daily_budget));
            } else {
              // Update daily budget hint without rebasing cash or history until a coherent list succeeds
              setDailyBudgetLimit(Math.max(0, summaryResult.data.daily_budget));
              if (attempt < MAX_DELETE_REFRESH_RETRIES) {
                scheduleDeleteRetry(attempt + 1);
              }
            }
          } catch {
            if (canFetchHistory && isRefreshActive() && attempt < MAX_DELETE_REFRESH_RETRIES) {
              scheduleDeleteRetry(attempt + 1);
            }
          }
        };

        await runDeleteRefresh(0);
      }

      return { ok: true };
    },
    [auth, isApiSessionReady, reconcileBalance]
  );

  // Recorded balance may go negative when spending exceeds current funds.
  const availableBalance = useMemo(
    () => balanceBeforeRecordedExpenses + computeNetCashDelta(allTransactions),
    [balanceBeforeRecordedExpenses, allTransactions]
  );

  // Daily summaries dynamically generated for the active year and month
  const dailySummaries = useMemo(() => {
    return generateMonthSummaries(activeYear, activeMonth, transactions, dailyBudgetLimit);
  }, [activeYear, activeMonth, transactions, dailyBudgetLimit]);

  // Monthly summary derived directly and coherently from the daily aggregation
  const monthlySummary = useMemo(() => {
    return deriveMonthlyBudgetSummary(activeYear, activeMonth, dailySummaries);
  }, [activeYear, activeMonth, dailySummaries]);

  const getSummaryForDate = useCallback(
    (date: string): DailyExpenseSummary => {
      if (dailySummaries[date]) {
        return dailySummaries[date];
      }
      const dayTxs = transactions.filter((tx) => tx.date === date);
      return buildDailyExpenseSummary(date, dayTxs, dailyBudgetLimit);
    },
    [dailySummaries, transactions, dailyBudgetLimit]
  );

  const remainingTodayBudget = useMemo(() => {
    return dailyBudgetLimit - getSummaryForDate(selectedDate).totalSpent;
  }, [dailyBudgetLimit, getSummaryForDate, selectedDate]);

  const dataValue = useMemo<LedgerDataContextType>(() => {
    return {
      availableBalance,
      isBalanceVisible,
      toggleBalanceVisibility,
      selectedDate,
      setSelectedDate,
      activeYear,
      activeMonth,
      setActiveYearMonth,
      transactions,
      historyTransactions: allTransactions,
      addTransaction,
      addConfirmedExpense,
      deleteTransaction,
      monthlySummary,
      dailySummaries,
      getSummaryForDate,
      dailyBudgetLimit,
      remainingTodayBudget,
      onboardingProfile,
      applyOnboardingProfile,
    };
  }, [
    availableBalance,
    isBalanceVisible,
    toggleBalanceVisibility,
    selectedDate,
    activeYear,
    activeMonth,
    setActiveYearMonth,
    transactions,
    allTransactions,
    addTransaction,
    addConfirmedExpense,
    deleteTransaction,
    monthlySummary,
    dailySummaries,
    getSummaryForDate,
    dailyBudgetLimit,
    remainingTodayBudget,
    onboardingProfile,
    applyOnboardingProfile,
  ]);

  const uiValue = useMemo<LedgerUIContextType>(() => {
    return {
      isDaySheetOpen,
      openDaySheet,
      closeDaySheet,
      isManualEntryOpen,
      openManualEntry,
      closeManualEntry,
      pendingAiDraft,
      isAiConfirmationOpen,
      openAiConfirmation,
      updatePendingAiDraft,
      closeAiConfirmation,
      confirmAiDraft,
      toastMessage,
      showSuccessToast,
      dismissToast,
      manualEntryPrefill,
      setManualEntryPrefill,
    };
  }, [
    isDaySheetOpen,
    openDaySheet,
    closeDaySheet,
    isManualEntryOpen,
    openManualEntry,
    closeManualEntry,
    pendingAiDraft,
    isAiConfirmationOpen,
    openAiConfirmation,
    updatePendingAiDraft,
    closeAiConfirmation,
    confirmAiDraft,
    toastMessage,
    showSuccessToast,
    dismissToast,
    manualEntryPrefill,
    setManualEntryPrefill,
  ]);

  return (
    <LedgerDataContext.Provider value={dataValue}>
      <LedgerUIContext.Provider value={uiValue}>{children}</LedgerUIContext.Provider>
    </LedgerDataContext.Provider>
  );
}

export function useOptionalLedger(): LedgerContextType | null {
  const data = useContext(LedgerDataContext);
  const ui = useContext(LedgerUIContext);
  return useMemo(() => (data && ui ? { ...data, ...ui } : null), [data, ui]);
}

export function useLedger(): LedgerContextType {
  const ctx = useOptionalLedger();
  if (!ctx) {
    throw new Error('useLedger must be used within a LedgerProvider');
  }
  return ctx;
}
