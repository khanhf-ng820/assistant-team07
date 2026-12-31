import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState, Platform } from 'react-native';
import { dismissNotificationCaptureTrayDraft } from '../../modules/notification-capture/src';
import type {
  BudgetSummaryResponse,
  GoalResponse,
  SavingsMovementResponse,
  TransactionResponse,
} from '../api/contracts';
import { isApiError } from '../api/errors';
import { useOptionalAuth } from '../auth/AuthContext';
import { computeDailyAllowance } from '../budget/allowance';
import { daysLeftInFinancialMonth, financialMonthOf, type FinancialMonth } from '../budget/financialMonth';
import {
  buildDailyExpenseSummary,
  DAILY_BUDGET_LIMIT,
  derivePeriodSummary,
  generateMonthSummaries,
  INITIAL_AVAILABLE_BALANCE,
  INITIAL_TRANSACTIONS,
} from '../fixtures/initialLedger';
import {
  calculateOnboardingBudgetPreview,
  type OnboardingProfile,
} from '../onboarding/financialOnboarding';
import { paydayOf, unpaidBillsVnd, upcomingFixedVnd } from '../planner/fixedItems';
import type { PlannedEntry } from '../planner/types';
import {
  getCachedTxTimeOverride,
  loadTxTimeOverridesWithStatus,
  removeTxTimeOverride,
  setTxTimeOverride,
} from '../ledger/txTimeStore';
import { addDays, MAX_VND, parseLocalDate, recommendSavings, todayInVietnam } from '../savings/goal';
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
  isDailyExpense,
  isIncomeTransaction,
  type TransactionKind,
  MonthlyBudgetSummary,
  parseIsoDate,
  Transaction,
} from '../types/transaction';

export type ApplyOnboardingProfileResult =
  | { readonly ok: true; readonly persistedToApi: boolean }
  | { readonly ok: false; readonly error: string };

export interface SaveActiveGoalDraft {
  readonly title: string;
  readonly targetVnd: number;
  readonly deadline: string;
}

export type GoalMutationResult =
  | { readonly ok: true; readonly goal: GoalResponse; readonly persistedToApi: boolean }
  | { readonly ok: false; readonly error: string };

/** Everything the on-device ledger needs to continue after a restart. Local mode only (ADR-0001). */
export interface LocalLedgerSnapshot {
  readonly version: 1;
  readonly transactions: readonly Transaction[];
  readonly balanceBeforeRecordedExpenses: number;
  readonly activeGoal: GoalResponse | null;
  readonly unpaidCommitments: number;
  readonly savingsReserved: number;
  readonly onboardingProfile: OnboardingProfile | null;
  /** Newest first. Missing in documents saved before savings had a history. */
  readonly savingsMovements?: readonly SavingsMovementResponse[];
}

interface ServerBudgetAnchor {
  readonly summary: BudgetSummaryResponse;
  readonly netCashDeltaAtFetch: number;
  readonly todayExpenseAtFetch: number;
}

const MAX_BUDGET_SNAPSHOT_ATTEMPTS = 3;
const STALE_BUDGET_SNAPSHOT_MESSAGE =
  'Dữ liệu ngân sách đang thay đổi. Nhấn Thử lại để cập nhật.';

/** Shown wherever a budget write is refused because the server's budget could not be read. */
export const BUDGET_READ_ONLY_MESSAGE =
  'Đang ở chế độ chỉ đọc. Vui lòng nhấn Thử lại để đồng bộ ngân sách.';

/** Shortest reason accepted for taking money out of savings; the same as on the server. */
export const MIN_WITHDRAWAL_REASON_LENGTH = 3;
export const MAX_WITHDRAWAL_REASON_LENGTH = 200;
/** More than a year of daily deposits, so a long streak is never cut short. */
const MAX_SAVINGS_MOVEMENTS = 400;

/** One key per confirmation; reuse it for a retry of the same amount and reason. */
export const newMovementKey = () => `savings-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export function computeAllocatablePool(
  cash: number,
  unpaidCommitments: number,
  savingsAllocated: number
): number {
  return Math.max(0, cash - unpaidCommitments - savingsAllocated);
}

function computeNetCashDelta(transactions: readonly Transaction[]): number {
  return transactions.reduce(
    (sum, tx) => sum + (isIncomeTransaction(tx) ? tx.amount : -tx.amount),
    0
  );
}

/** Spending of one day; monthly bills were set aside before and do not count. */
function computeExpenseForDate(transactions: readonly Transaction[], date: string): number {
  return transactions.reduce(
    (sum, tx) => (isDailyExpense(tx) && tx.date === date ? sum + tx.amount : sum),
    0
  );
}

function buildLocalGoalResponse(input: {
  id?: string;
  title: string;
  targetVnd: number;
  deadline: string;
  allocatedAmount: number;
  today: string;
  createdAt?: string;
}): GoalResponse {
  const recommendation = recommendSavings({
    targetVnd: input.targetVnd,
    savedVnd: input.allocatedAmount,
    today: input.today,
    deadline: input.deadline,
  });
  return {
    id: input.id ?? 'local-goal-active',
    title: input.title,
    target_amount: input.targetVnd,
    deadline: input.deadline,
    allocated_amount: input.allocatedAmount,
    remaining_target: recommendation.remainingVnd,
    saving_days: Math.max(0, recommendation.savingDays),
    suggested_daily_saving: recommendation.dailyVnd ?? 0,
    status: recommendation.status,
    is_completed: recommendation.status === 'completed',
    created_at: input.createdAt ?? new Date().toISOString(),
  };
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
  /** Cash: everything received minus everything spent, savings and unpaid bills included. */
  availableBalance: number;
  /** What can really be used until the next payday; below zero when savings and bills hold more than there is. */
  remainingBalance: number;
  /** Day of the month on which the financial month starts. */
  payday: number;
  financialMonth: FinancialMonth;
  isBalanceVisible: boolean;
  toggleBalanceVisibility: () => void;
  selectedDate: string;
  setSelectedDate: (date: string) => void;
  activeYear: number;
  activeMonth: number;
  setActiveYearMonth: (year: number, month: number) => void;
  transactions: Transaction[];
  historyTransactions: Transaction[];
  /** Pass a stable `id` to make the write idempotent; an existing id is left untouched. */
  addTransaction: (tx: Omit<Transaction, 'id' | 'createdAt'> & { id?: string }) => void;
  addConfirmedExpense: (tx: TransactionResponse, overrides?: { time?: string }) => void;
  deleteTransaction: (id: string) => Promise<DeleteTransactionResult>;
  monthlySummary: MonthlyBudgetSummary;
  dailySummaries: Record<string, DailyExpenseSummary>;
  getSummaryForDate: (date: string) => DailyExpenseSummary;
  dailyBudgetLimit: number;
  /** Allowance calculated from the budget, before the student's own daily target. */
  calculatedDailyBudget: number;
  dailySpendTargetVnd: number | null;
  /** The limit the student set for today only, or null. */
  todayLimitVnd: number | null;
  /** The limit of one day: its own if the student set one, else the usual daily limit. */
  getDailyLimit: (date: string) => number;
  remainingTodayBudget: number;
  activeGoal: GoalResponse | null;
  budgetSummary: BudgetSummaryResponse | null;
  safeToSpend: number;
  protectedFunds: number;
  savingsAllocated: number;
  savingsReserved: number;
  unpaidCommitments: number;
  spentToday: number;
  isOfflineFallback: boolean;
  budgetSyncError: string | null;
  /** False in API mode until a real or cached server budget has been applied. */
  isBudgetAvailable: boolean;
  /** Single source for disabling budget/goal writes (UI actions and context guards). */
  isBudgetReadOnly: boolean;
  isHydratingBudget: boolean;
  /** False when the server could not be read; the last data stays and the reason is shown. */
  refreshBudgetAndGoal: () => Promise<boolean>;
  saveActiveGoal: (draft: SaveActiveGoalDraft, today?: string) => Promise<GoalMutationResult>;
  /** `key` makes a retry of the same confirmation safe. */
  allocateToActiveGoal: (
    amountVnd: number,
    today?: string,
    key?: string,
    /** The day the saving belongs to, when a finished day is settled later. */
    movementDate?: string
  ) => Promise<GoalMutationResult>;
  /** Takes money out of savings. The reason is required and kept in `savingsMovements`. */
  withdrawFromActiveGoal: (amountVnd: number, reason: string, today?: string, key?: string) => Promise<GoalMutationResult>;
  /** Deposits and withdrawals, newest first; null until the server's history has been read. */
  savingsMovements: readonly SavingsMovementResponse[] | null;
  /** False when the history could not be read; see `savingsHistoryError`. */
  refreshSavingsMovements: () => Promise<boolean>;
  /** Why the history could not be refreshed; the last one read stays visible. */
  savingsHistoryError: string | null;
  onboardingProfile: OnboardingProfile | null;
  applyOnboardingProfile: (
    profile: OnboardingProfile,
    today?: string,
    options?: ApplyProfileOptions
  ) => Promise<ApplyOnboardingProfileResult>;
  /** Tells the server the payday and the bills still to be paid, which only the phone knows (ADR-0010). */
  syncFixedBudget: (budget: FixedBudget) => Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }>;
}

export interface FixedBudget {
  readonly payday: number;
  readonly unpaidVnd: number;
}

export interface ApplyProfileOptions {
  readonly seedTransactions?: readonly Transaction[];
  /** Cash at the start, when the monthly pay is recorded as an entry of its own. */
  readonly openingBalanceVnd?: number;
  readonly fixed?: FixedBudget;
}

export interface ManualEntryPrefill {
  amount: string;
  categoryId: CategoryId;
  note: string;
  date: string;
  kind?: TransactionKind;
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
    ...(tx.is_fixed ? { fixed: true } : {}),
  };
}

export interface LedgerProviderProps {
  children: React.ReactNode;
  initialDate?: string;
  initialTransactions?: Transaction[];
  /** Saved on-device ledger; ignored when an API is configured. */
  initialSnapshot?: LocalLedgerSnapshot | null;
  onSnapshotChange?: (snapshot: LocalLedgerSnapshot) => void;
  /** Daily target the student chose; null follows the calculated allowance. */
  dailySpendTargetVnd?: number | null;
  /** Limits for single days (YYYY-MM-DD); they leave every other day unchanged. */
  dayLimits?: Readonly<Record<string, number>>;
  /** The limits finished days really had. */
  pastLimits?: Readonly<Record<string, number>>;
  /** Planned entries, for the payday and the bills still to be paid. */
  plans?: readonly PlannedEntry[];
  /** False for data of earlier versions, whose bills are only known as one sum. */
  hasFixedItems?: boolean;
}

const NO_DAY_LIMITS: Readonly<Record<string, number>> = {};
const NO_PLANS: readonly PlannedEntry[] = [];

export function LedgerProvider({
  children,
  initialDate,
  initialTransactions,
  initialSnapshot,
  onSnapshotChange,
  dailySpendTargetVnd = null,
  dayLimits = NO_DAY_LIMITS,
  pastLimits = NO_DAY_LIMITS,
  plans = NO_PLANS,
  hasFixedItems = false,
}: LedgerProviderProps) {
  const auth = useOptionalAuth();
  const savedLedger = auth?.isApiConfigured ? null : (initialSnapshot ?? null);
  const defaultDate = initialDate ?? todayInVietnam();
  const parsedDefault = parseIsoDate(defaultDate);
  const [isBalanceVisible, setIsBalanceVisible] = useState<boolean>(true);
  const [selectedDate, setSelectedDate] = useState<string>(defaultDate);
  const [activeYear, setActiveYear] = useState<number>(parsedDefault.year);
  const [activeMonth, setActiveMonth] = useState<number>(parsedDefault.month);
  const [{ transactions: allTransactions, balanceBeforeRecordedExpenses }, setLedger] = useState(() => {
    if (savedLedger) {
      return {
        transactions: [...savedLedger.transactions],
        balanceBeforeRecordedExpenses: savedLedger.balanceBeforeRecordedExpenses,
      };
    }
    const seedTransactions =
      initialTransactions ?? (auth?.isApiConfigured ? [] : INITIAL_TRANSACTIONS);
    return {
      transactions: seedTransactions,
      balanceBeforeRecordedExpenses:
        INITIAL_AVAILABLE_BALANCE - computeNetCashDelta(seedTransactions),
    };
  });
  const transactions = useMemo(
    () => allTransactions.filter((tx) => !isIncomeTransaction(tx)),
    [allTransactions]
  );
  const [dailyBudgetLimit, setDailyBudgetLimit] = useState<number>(DAILY_BUDGET_LIMIT);
  const payday = paydayOf(plans);
  const [activeGoal, setActiveGoal] = useState<GoalResponse | null>(
    savedLedger?.activeGoal ?? null
  );
  const [serverBudgetAnchor, setServerBudgetAnchor] = useState<ServerBudgetAnchor | null>(null);
  const [savedUnpaidCommitments, setSavedUnpaidCommitments] = useState<number>(
    savedLedger?.unpaidCommitments ?? 0
  );
  const localUnpaidCommitments = hasFixedItems ? unpaidBillsVnd(plans, defaultDate) : savedUnpaidCommitments;
  const [isOfflineFallback, setIsOfflineFallback] = useState<boolean>(false);
  const [budgetSyncError, setBudgetSyncError] = useState<string | null>(null);
  const [isHydratingBudget, setIsHydratingBudget] = useState<boolean>(false);
  const [onboardingProfile, setOnboardingProfile] = useState<OnboardingProfile | null>(
    savedLedger?.onboardingProfile ?? null
  );
  const [savingsMovements, setSavingsMovements] = useState<readonly SavingsMovementResponse[] | null>(
    auth?.isApiConfigured ? null : (savedLedger?.savingsMovements ?? [])
  );
  /** Set while the shown history may be out of date, because the last refresh failed. */
  const [savingsHistoryError, setSavingsHistoryError] = useState<string | null>(null);
  const savingsMovementsSeqRef = useRef(0);
  const referenceToday = defaultDate;
  const referenceTodayRef = useRef<string>(referenceToday);
  const allTransactionsRef = useRef<Transaction[]>(allTransactions);
  useEffect(() => {
    referenceTodayRef.current = referenceToday;
  }, [referenceToday]);
  useEffect(() => {
    allTransactionsRef.current = allTransactions;
  }, [allTransactions]);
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
  const budgetRefreshSeqRef = useRef(0);
  const budgetHydrationSeqRef = useRef(0);
  const deleteRefreshTokenRef = useRef(0);
  const isMountedRef = useRef(true);
  const deleteRefreshTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  const isApiSessionReady = Boolean(
    auth?.isApiConfigured && (auth.status === 'authenticated' || auth.status === 'local_dev')
  );
  const isBudgetAvailable = !auth?.isApiConfigured || serverBudgetAnchor !== null;
  const isBudgetReadOnly =
    Boolean(auth?.isApiConfigured) &&
    (isOfflineFallback || budgetSyncError !== null || !isBudgetAvailable);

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

  const isFirstSnapshotRef = useRef(true);
  useEffect(() => {
    if (auth?.isApiConfigured || !onSnapshotChange) return;
    if (isFirstSnapshotRef.current) {
      isFirstSnapshotRef.current = false;
      return;
    }
    onSnapshotChange({
      version: 1,
      transactions: allTransactions,
      balanceBeforeRecordedExpenses,
      activeGoal,
      unpaidCommitments: localUnpaidCommitments,
      // Savings come from what a day leaves over (ADR-0010), so nothing is reserved in advance any more.
      savingsReserved: 0,
      onboardingProfile,
      savingsMovements: savingsMovements ?? [],
    });
  }, [
    activeGoal,
    allTransactions,
    auth?.isApiConfigured,
    balanceBeforeRecordedExpenses,
    localUnpaidCommitments,
    onSnapshotChange,
    onboardingProfile,
    savingsMovements,
  ]);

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
      if (auth?.isApiConfigured) {
        let resetCancelled = false;
        void Promise.resolve().then(() => {
          if (resetCancelled) return;
          setActiveGoal(null);
          setServerBudgetAnchor(null);
          setIsOfflineFallback(false);
          setBudgetSyncError(null);
          setIsHydratingBudget(false);
          // The history holds the student's own reasons, so it must not outlive their session.
          savingsMovementsSeqRef.current += 1;
          setSavingsMovements(null);
          setSavingsHistoryError(null);
        });
        return () => {
          resetCancelled = true;
        };
      }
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
    let hydrationInFlight = false;
    let pendingForegroundRefresh = false;
    let previousAppState: string = AppState?.currentState ?? 'active';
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
          setActiveGoal(goalResult.data);
          applyGoalProfile(
            goalResult.data,
            summaryResult.data.cash,
            summaryResult.data.unpaid_commitments
          );
        } else if (goalAbsentRevision !== undefined) {
          setActiveGoal(null);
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

    const hydrateFromApi = async (options?: { isForegroundRefresh?: boolean }): Promise<void> => {
      const isForegroundRefresh = Boolean(options?.isForegroundRefresh);
      hydrationInFlight = true;
      if (!isForegroundRefresh) {
        setIsHydratingBudget(true);
      }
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
            !isForegroundRefresh &&
            attempt === 0 &&
            scheduledRetries === 0 &&
            startSeq === initialSeq;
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
          const usedOfflineFallback = Boolean(summaryResult.fromCache || goalResult?.fromCache);
          const fallbackErrorMessage = summaryResult.fromCache
            ? summaryResult.error.userMessage
            : goalResult?.fromCache
              ? goalResult.error.userMessage
              : null;
          setIsOfflineFallback(usedOfflineFallback);
          setBudgetSyncError(
            usedOfflineFallback
              ? fallbackErrorMessage ??
                  'Không thể kết nối máy chủ. Đang hiển thị dữ liệu gần nhất.'
              : null
          );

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
            setServerBudgetAnchor({
              summary,
              netCashDeltaAtFetch: computeNetCashDelta(mappedTransactions),
              todayExpenseAtFetch: computeExpenseForDate(
                mappedTransactions,
                referenceTodayRef.current
              ),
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
            if (mappedTransactions === null) {
              setServerBudgetAnchor({
                summary,
                netCashDeltaAtFetch: computeNetCashDelta(allTransactionsRef.current),
                todayExpenseAtFetch: computeExpenseForDate(
                  allTransactionsRef.current,
                  referenceTodayRef.current
                ),
              });
            }
            if (!goalReadFailed) {
              setActiveGoal(null);
            }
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
            setServerBudgetAnchor({
              summary,
              netCashDeltaAtFetch: computeNetCashDelta(allTransactionsRef.current),
              todayExpenseAtFetch: computeExpenseForDate(
                allTransactionsRef.current,
                referenceTodayRef.current
              ),
            });
            setDailyBudgetLimit(Math.max(0, summary.daily_budget));
          }

          if (goalResult) {
            setActiveGoal(goalResult.data);
            applyGoalProfile(
              goalResult.data,
              summary.cash,
              summary.unpaid_commitments
            );
          } else if (!goalReadFailed) {
            setActiveGoal(null);
          }
          completed = true;
          break;
        }
        if (!cancelled && !completed && (sawMismatchOrInterruption || shouldScheduleRetry) && scheduledRetries < 5) {
          scheduledRetries += 1;
          retryTimer = setTimeout(() => {
            retryTimer = null;
            if (!cancelled) {
              void hydrateFromApi({ isForegroundRefresh });
            }
          }, 250);
        }
      } catch (err) {
        if (!cancelled && !isForegroundRefresh) {
          setIsOfflineFallback(true);
          setBudgetSyncError(
            isApiError(err)
              ? err.userMessage
              : 'Không thể kết nối máy chủ. Vui lòng thử lại.'
          );
        }
        if (
          !cancelled &&
          !isForegroundRefresh &&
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
      } finally {
        hydrationInFlight = false;
        if (!cancelled && !isForegroundRefresh) {
          setIsHydratingBudget(false);
        }
        if (!cancelled && pendingForegroundRefresh) {
          pendingForegroundRefresh = false;
          void hydrateFromApi({ isForegroundRefresh: true });
        }
      }
    };

    void hydrateFromApi();

    const requestForegroundRefresh = () => {
      if (cancelled) {
        return;
      }
      if (retryTimer !== null) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      scheduledRetries = 0;
      if (hydrationInFlight) {
        pendingForegroundRefresh = true;
      } else {
        void hydrateFromApi({ isForegroundRefresh: true });
      }
    };

    const appStateSubscription =
      typeof AppState?.addEventListener === 'function'
        ? AppState.addEventListener('change', (nextState) => {
            const wasBackgrounded =
              previousAppState === 'background' || previousAppState === 'inactive';
            previousAppState = nextState;
            if (nextState === 'active' && wasBackgrounded) {
              requestForegroundRefresh();
            }
          })
        : null;

    let wasBlurred = false;
    const blurSubscription =
      Platform.OS === 'android' && typeof AppState?.addEventListener === 'function'
        ? AppState.addEventListener('blur', () => {
            wasBlurred = true;
          })
        : null;
    const focusSubscription =
      Platform.OS === 'android' && typeof AppState?.addEventListener === 'function'
        ? AppState.addEventListener('focus', () => {
            if (wasBlurred) {
              wasBlurred = false;
              requestForegroundRefresh();
            }
          })
        : null;

    const deleteTimers = deleteRefreshTimersRef.current;
    return () => {
      cancelled = true;
      appStateSubscription?.remove?.();
      blurSubscription?.remove?.();
      focusSubscription?.remove?.();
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

  const recomputeDailyBudgetForTransactions = useCallback(
    (nextTransactions: readonly Transaction[]) => {
      const nextBalance =
        balanceBeforeRecordedExpenses + computeNetCashDelta(nextTransactions);
      const nextCommitments = serverBudgetAnchor
        ? serverBudgetAnchor.summary.unpaid_commitments
        : localUnpaidCommitments;
      const nextReserved = serverBudgetAnchor
        ? serverBudgetAnchor.summary.savings_reserved
        : 0;
      const nextAllocated =
        activeGoal?.allocated_amount ??
        (serverBudgetAnchor ? serverBudgetAnchor.summary.savings_allocated : 0);
      const nextProtected = nextCommitments + nextAllocated + nextReserved;
      const todaySpentDelta = serverBudgetAnchor
        ? computeExpenseForDate(nextTransactions, referenceTodayRef.current) -
          serverBudgetAnchor.todayExpenseAtFetch
        : 0;
      const nextSpentToday = serverBudgetAnchor
        ? Math.max(0, serverBudgetAnchor.summary.spent_today + todaySpentDelta)
        : computeExpenseForDate(nextTransactions, referenceTodayRef.current);
      const effectiveDays = serverBudgetAnchor
        ? Math.max(1, serverBudgetAnchor.summary.days_remaining)
        : daysLeftInFinancialMonth(referenceTodayRef.current, payday);
      setDailyBudgetLimit(
        computeDailyAllowance({
          cash: nextBalance,
          protectedFunds: nextProtected,
          spentToday: nextSpentToday,
          daysRemaining: effectiveDays,
        })
      );
    },
    [
      activeGoal?.allocated_amount,
      balanceBeforeRecordedExpenses,
      localUnpaidCommitments,
      payday,
      serverBudgetAnchor,
    ]
  );

  const addTransaction = useCallback(
    (txData: Omit<Transaction, 'id' | 'createdAt'> & { id?: string }) => {
      const newTx: Transaction = {
        ...txData,
        id: txData.id ?? `tx-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        createdAt: new Date().toISOString(),
      };
      if (allTransactionsRef.current.some((tx) => tx.id === newTx.id)) return;

      ledgerMutationSeqRef.current += 1;
      setLedger((previous) =>
        previous.transactions.some((tx) => tx.id === newTx.id)
          ? previous
          : { ...previous, transactions: [newTx, ...previous.transactions] }
      );
      // Synchronous local mutation has no server refresh, so recompute immediately for income.
      if (isIncomeTransaction(txData)) {
        recomputeDailyBudgetForTransactions([newTx, ...allTransactionsRef.current]);
      }
    },
    [recomputeDailyBudgetForTransactions]
  );

  const applyOnboardingProfile = useCallback(
    async (
      profile: OnboardingProfile,
      today?: string,
      options?: ApplyProfileOptions
    ): Promise<ApplyOnboardingProfileResult> => {
      const effectiveToday = today ?? todayInVietnam();
      const preview = calculateOnboardingBudgetPreview({
        monthlyAllowanceVnd: profile.monthlyAllowanceVnd,
        commitments: profile.commitments,
        goal: profile.goal,
        today: effectiveToday,
        payday: options?.fixed?.payday ?? payday,
      });
      const openingBalanceVnd = options?.openingBalanceVnd ?? profile.monthlyAllowanceVnd;
      const unpaidVnd = options?.fixed?.unpaidVnd ?? preview.totalCommitmentsVnd;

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
            opening_balance: openingBalanceVnd,
            unpaid_commitments: unpaidVnd,
            savings_reserved: 0,
            ...(options?.fixed ? { payday: options.fixed.payday } : {}),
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
            savedGoal = await auth.apiClient.allocateToActiveGoal(
              { amount: allocationDelta },
              // Money that was in the jar before this month is not a saving of today.
              options?.openingBalanceVnd === undefined
                ? effectiveToday
                : addDays(financialMonthOf(effectiveToday, options.fixed?.payday ?? payday).start, -1)
            );
          }

          let authoritativeBalance = openingBalanceVnd;
          let authoritativeDailyLimit = Math.max(0, preview.dailyAllowanceVnd);
          try {
            const summaryResult = await auth.apiClient.getBudgetSummary(
              { today: effectiveToday },
              { allowOfflineFallback: false }
            );
            authoritativeBalance = summaryResult.data.cash;
            authoritativeDailyLimit = Math.max(0, summaryResult.data.daily_budget);
            setServerBudgetAnchor({
              summary: summaryResult.data,
              netCashDeltaAtFetch: computeNetCashDelta(allTransactionsRef.current),
              todayExpenseAtFetch: computeExpenseForDate(
                allTransactionsRef.current,
                referenceToday
              ),
            });
            setIsOfflineFallback(false);
            setBudgetSyncError(null);
          } catch {
            // Fall back to deterministic preview if immediate post-write summary read fails
          }

          profileWriteGenRef.current += 1;
          setOnboardingProfile(profile);
          setActiveGoal(savedGoal);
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
      setSavedUnpaidCommitments(unpaidVnd);
      setActiveGoal(
        buildLocalGoalResponse({
          id: activeGoal?.id,
          title: profile.goal.title,
          targetVnd: profile.goal.targetVnd,
          deadline: profile.goal.deadline,
          allocatedAmount: Math.max(0, Math.trunc(profile.goal.initialSavedVnd)),
          today: effectiveToday,
          createdAt: profile.completedAt,
        })
      );
      const seedTransactions = options?.seedTransactions;
      if (seedTransactions) {
        setLedger({
          transactions: [...seedTransactions],
          balanceBeforeRecordedExpenses:
            openingBalanceVnd - computeNetCashDelta(seedTransactions),
        });
      } else {
        reconcileBalance(openingBalanceVnd);
      }
      setDailyBudgetLimit(Math.max(0, preview.dailyAllowanceVnd));
      return { ok: true, persistedToApi: false };
    },
    [activeGoal?.id, auth, isApiSessionReady, payday, reconcileBalance, referenceToday]
  );

  const syncServerBudgetAndGoal = useCallback(
    async (today?: string): Promise<boolean> => {
      if (!auth?.isApiConfigured || !isApiSessionReady) {
        return false;
      }
      const reqSeq = ++budgetRefreshSeqRef.current;
      const startEpoch = sessionEpochRef.current;
      const effectiveToday = today ?? referenceToday;
      const isSuperseded = () =>
        !isMountedRef.current ||
        startEpoch !== sessionEpochRef.current ||
        reqSeq !== budgetRefreshSeqRef.current;

      // Same snapshot guards as hydrateFromApi: retry when a ledger mutation landed while the
      // requests were in flight, when summary and goal disagree on ledger revision, or when the
      // snapshot is older than the revision already applied.
      for (let attempt = 0; attempt < MAX_BUDGET_SNAPSHOT_ATTEMPTS; attempt += 1) {
        const startSeq = ledgerMutationSeqRef.current;
        let goalAbsent = false;
        let goalAbsentRevision: number | undefined;
        let summaryResult: Awaited<ReturnType<typeof auth.apiClient.getBudgetSummary>>;
        let goalResult: Awaited<ReturnType<typeof auth.apiClient.getActiveGoal>> | null;
        try {
          [summaryResult, goalResult] = await Promise.all([
            auth.apiClient.getBudgetSummary(
              { today: effectiveToday },
              { allowOfflineFallback: false }
            ),
            typeof auth.apiClient.getActiveGoal === 'function'
              ? auth.apiClient
                  .getActiveGoal(effectiveToday, { allowOfflineFallback: false })
                  .catch((err) => {
                    if (isApiError(err) && (err.status === 404 || err.code === 'NOT_FOUND')) {
                      goalAbsent = true;
                      goalAbsentRevision = err.ledgerRevision;
                      return null;
                    }
                    throw err;
                  })
              : Promise.resolve(null),
          ]);
        } catch (err) {
          if (isSuperseded()) {
            return false;
          }
          throw err;
        }
        if (isSuperseded()) {
          return false;
        }
        if (ledgerMutationSeqRef.current !== startSeq) {
          continue;
        }
        const summaryRev = summaryResult.ledgerRevision;
        const goalRev = goalResult?.ledgerRevision ?? goalAbsentRevision;
        if (summaryRev !== undefined && goalRev !== undefined && summaryRev !== goalRev) {
          continue;
        }
        const snapshotRev = summaryRev ?? goalRev;
        if (
          snapshotRev !== undefined &&
          appliedLedgerRevisionRef.current !== null &&
          snapshotRev < appliedLedgerRevisionRef.current
        ) {
          continue;
        }
        const summary = summaryResult.data;
        ledgerMutationSeqRef.current += 1;
        if (snapshotRev !== undefined) {
          appliedLedgerRevisionRef.current = snapshotRev;
        }
        reconcileBalance(summary.cash);
        setServerBudgetAnchor({
          summary,
          netCashDeltaAtFetch: computeNetCashDelta(allTransactionsRef.current),
          todayExpenseAtFetch: computeExpenseForDate(allTransactionsRef.current, referenceToday),
        });
        setDailyBudgetLimit(Math.max(0, summary.daily_budget));
        setIsOfflineFallback(false);
        setBudgetSyncError(null);
        if (goalResult) {
          setActiveGoal(goalResult.data);
          applyGoalProfile(goalResult.data, summary.cash, summary.unpaid_commitments);
        } else if (goalAbsent) {
          setActiveGoal(null);
        }
        return true;
      }
      if (isSuperseded()) {
        return false;
      }
      throw new Error(STALE_BUDGET_SNAPSHOT_MESSAGE);
    },
    [applyGoalProfile, auth, isApiSessionReady, reconcileBalance, referenceToday]
  );

  const syncFixedBudget = useCallback<LedgerDataContextType['syncFixedBudget']>(
    async ({ payday: nextPayday, unpaidVnd }) => {
      if (!auth?.isApiConfigured) return { ok: true };
      if (!isApiSessionReady || isBudgetReadOnly) return { ok: false, error: BUDGET_READ_ONLY_MESSAGE };
      try {
        await auth.apiClient.configureBudget({ payday: nextPayday, unpaid_commitments: unpaidVnd, savings_reserved: 0 });
        await syncServerBudgetAndGoal();
        return { ok: true };
      } catch (err) {
        return { ok: false, error: isApiError(err) ? err.userMessage : 'Chưa cập nhật được ngân sách trên máy chủ.' };
      }
    },
    [auth, isApiSessionReady, isBudgetReadOnly, syncServerBudgetAndGoal]
  );

  const refreshBudgetAndGoal = useCallback(async (): Promise<boolean> => {
    if (!auth?.isApiConfigured || !isApiSessionReady) {
      return true;
    }
    const startEpoch = sessionEpochRef.current;
    const hydrationSeq = ++budgetHydrationSeqRef.current;
    setIsHydratingBudget(true);
    const syncPromise = syncServerBudgetAndGoal(referenceToday);
    const reqSeq = budgetRefreshSeqRef.current;
    const isCurrentSync = () =>
      isMountedRef.current &&
      startEpoch === sessionEpochRef.current &&
      reqSeq === budgetRefreshSeqRef.current;
    const isCurrentHydration = () =>
      isMountedRef.current &&
      startEpoch === sessionEpochRef.current &&
      hydrationSeq === budgetHydrationSeqRef.current;
    try {
      await syncPromise;
      return true;
    } catch (err) {
      // A newer request decides what is shown.
      if (!isCurrentSync()) {
        return true;
      }
      setIsOfflineFallback(true);
      setBudgetSyncError(
        isApiError(err)
          ? err.userMessage
          : err instanceof Error && err.message === STALE_BUDGET_SNAPSHOT_MESSAGE
            ? STALE_BUDGET_SNAPSHOT_MESSAGE
            : 'Không thể kết nối máy chủ. Vui lòng thử lại.'
      );
      return false;
    } finally {
      if (isCurrentHydration()) {
        setIsHydratingBudget(false);
      }
    }
  }, [auth?.isApiConfigured, isApiSessionReady, referenceToday, syncServerBudgetAndGoal]);

  const saveActiveGoal = useCallback(
    async (draft: SaveActiveGoalDraft, today?: string): Promise<GoalMutationResult> => {
      const effectiveToday = today ?? referenceToday;
      const trimmedTitle = draft.title.trim();
      if (trimmedTitle.length < 1 || trimmedTitle.length > 100) {
        return { ok: false, error: 'Nhập tên mục tiêu (1–100 ký tự).' };
      }
      if (!Number.isSafeInteger(draft.targetVnd) || draft.targetVnd < 1 || draft.targetVnd > MAX_VND) {
        return { ok: false, error: 'Nhập số tiền mục tiêu hợp lệ (VND).' };
      }
      const deadlineDay = parseLocalDate(draft.deadline);
      const todayDay = parseLocalDate(effectiveToday);
      if (deadlineDay === null) {
        return { ok: false, error: 'Nhập ngày theo dạng YYYY-MM-DD.' };
      }
      if (todayDay !== null && deadlineDay < todayDay) {
        return { ok: false, error: 'Hạn mục tiêu không được trước hôm nay.' };
      }

      if (auth?.isApiConfigured) {
        if (!isApiSessionReady) {
          return {
            ok: false,
            error: 'Phiên đăng nhập chưa sẵn sàng. Vui lòng đăng nhập lại trước khi lưu mục tiêu.',
          };
        }
        if (isBudgetReadOnly) {
          return {
            ok: false,
            error: BUDGET_READ_ONLY_MESSAGE,
          };
        }
        const payload = {
          title: trimmedTitle,
          target_amount: draft.targetVnd,
          deadline: draft.deadline.trim(),
        };
        try {
          let savedGoal: GoalResponse;
          if (activeGoal) {
            try {
              savedGoal = await auth.apiClient.updateActiveGoal(payload, effectiveToday);
            } catch (err) {
              if (isApiError(err) && (err.status === 404 || err.code === 'NOT_FOUND')) {
                savedGoal = await auth.apiClient.setActiveGoal(payload, effectiveToday);
              } else {
                throw err;
              }
            }
          } else {
            try {
              savedGoal = await auth.apiClient.setActiveGoal(payload, effectiveToday);
            } catch (err) {
              if (isApiError(err) && (err.status === 409 || err.code === 'CONFLICT')) {
                savedGoal = await auth.apiClient.updateActiveGoal(payload, effectiveToday);
              } else {
                throw err;
              }
            }
          }

          profileWriteGenRef.current += 1;
          setActiveGoal(savedGoal);
          try {
            await syncServerBudgetAndGoal(effectiveToday);
          } catch (syncErr) {
            // Goal write succeeded; keep returned goal state visible and surface non-blocking sync notice.
            setBudgetSyncError(
              isApiError(syncErr)
                ? syncErr.userMessage
                : 'Đã lưu mục tiêu nhưng chưa đồng bộ lại ngân sách. Nhấn Thử lại để cập nhật.'
            );
            applyGoalProfile(
              savedGoal,
              serverBudgetAnchor?.summary.cash ?? 0,
              serverBudgetAnchor?.summary.unpaid_commitments ?? 0
            );
          }
          return { ok: true, goal: savedGoal, persistedToApi: true };
        } catch (err) {
          return {
            ok: false,
            error: isApiError(err)
              ? err.userMessage
              : err instanceof Error && err.message
                ? err.message
                : 'Không thể lưu mục tiêu tiết kiệm. Vui lòng thử lại.',
          };
        }
      }

      const localGoal = buildLocalGoalResponse({
        id: activeGoal?.id,
        title: trimmedTitle,
        targetVnd: draft.targetVnd,
        deadline: draft.deadline.trim(),
        allocatedAmount: activeGoal?.allocated_amount ?? 0,
        today: effectiveToday,
        createdAt: activeGoal?.created_at,
      });
      profileWriteGenRef.current += 1;
      setActiveGoal(localGoal);
      if (onboardingProfile) {
        setDailyBudgetLimit(
          computeDailyAllowance({
            cash: balanceBeforeRecordedExpenses + computeNetCashDelta(allTransactionsRef.current),
            protectedFunds: localUnpaidCommitments + localGoal.allocated_amount,
            spentToday: computeExpenseForDate(allTransactionsRef.current, effectiveToday),
            daysRemaining: daysLeftInFinancialMonth(effectiveToday, payday),
          })
        );
      }
      setOnboardingProfile((prev) =>
        prev
          ? {
              ...prev,
              goal: {
                ...prev.goal,
                title: localGoal.title,
                targetVnd: localGoal.target_amount,
                deadline: localGoal.deadline,
                initialSavedVnd: localGoal.allocated_amount,
              },
            }
          : prev
      );
      return { ok: true, goal: localGoal, persistedToApi: false };
    },
    [
      activeGoal,
      applyGoalProfile,
      auth,
      balanceBeforeRecordedExpenses,
      isApiSessionReady,
      isBudgetReadOnly,
      localUnpaidCommitments,
      onboardingProfile,
      payday,
      referenceToday,
      serverBudgetAnchor,
      syncServerBudgetAndGoal,
    ]
  );

  const apiClient = auth?.apiClient;
  const refreshSavingsMovements = useCallback(async (): Promise<boolean> => {
    if (!auth?.isApiConfigured || !isApiSessionReady || !apiClient) return true;
    // Only the newest request counts: one sent before a deposit must not hide that deposit.
    const startEpoch = sessionEpochRef.current;
    const reqSeq = ++savingsMovementsSeqRef.current;
    const isCurrent = () =>
      isMountedRef.current && startEpoch === sessionEpochRef.current && reqSeq === savingsMovementsSeqRef.current;
    try {
      const movements = await apiClient.listSavingsMovements();
      if (!isCurrent()) return true;
      setSavingsMovements(movements);
      setSavingsHistoryError(null);
      return true;
    } catch (err) {
      if (!isCurrent()) return true;
      setSavingsHistoryError(isApiError(err) ? err.userMessage : 'Không thể kết nối máy chủ.');
      return false;
    }
  }, [apiClient, auth?.isApiConfigured, isApiSessionReady]);

  // Solutions need to know what was saved today, so the history is read at the start, not on first use.
  const goalId = activeGoal?.id;
  useEffect(() => {
    if (goalId) void refreshSavingsMovements();
  }, [goalId, refreshSavingsMovements]);

  /** Adds one line to the on-device history. The server keeps its own in API mode. */
  const addLocalMovement = useCallback(
    (movement: Omit<SavingsMovementResponse, 'created_at'>) =>
      setSavingsMovements((previous) =>
        [{ ...movement, created_at: new Date().toISOString() }, ...(previous ?? [])].slice(0, MAX_SAVINGS_MOVEMENTS)
      ),
    []
  );

  const allocateToActiveGoal = useCallback(
    async (
      amountVnd: number,
      today?: string,
      key: string = newMovementKey(),
      movementDate?: string
    ): Promise<GoalMutationResult> => {
      const effectiveToday = today ?? referenceToday;
      if (!activeGoal) {
        return { ok: false, error: 'Chưa có mục tiêu tiết kiệm đang hoạt động.' };
      }
      if (!Number.isSafeInteger(amountVnd) || amountVnd <= 0 || amountVnd > MAX_VND) {
        return { ok: false, error: 'Nhập số tiền đút heo hợp lệ (số nguyên dương VND).' };
      }

      const currentCash =
        balanceBeforeRecordedExpenses + computeNetCashDelta(allTransactionsRef.current);
      const currentCommitments = serverBudgetAnchor
        ? serverBudgetAnchor.summary.unpaid_commitments
        : localUnpaidCommitments;
      const currentAllocated = activeGoal.allocated_amount;
      const allocatablePool = computeAllocatablePool(
        currentCash,
        currentCommitments,
        currentAllocated
      );

      if (allocatablePool <= 0) {
        return { ok: false, error: 'Hiện không còn tiền khả dụng (0 ₫) để đút heo.' };
      }
      if (amountVnd > allocatablePool) {
        return {
          ok: false,
          error: `Số tiền vượt quá mức khả dụng để đút heo (${formatVND(allocatablePool)}).`,
        };
      }

      if (auth?.isApiConfigured) {
        if (!isApiSessionReady) {
          return {
            ok: false,
            error: 'Phiên đăng nhập chưa sẵn sàng. Vui lòng đăng nhập lại trước khi đút heo.',
          };
        }
        if (isBudgetReadOnly) {
          return {
            ok: false,
            error: BUDGET_READ_ONLY_MESSAGE,
          };
        }
        try {
          const updatedGoal = await auth.apiClient.allocateToActiveGoal(
            { amount: amountVnd, idempotency_key: key },
            movementDate ?? effectiveToday
          );
          profileWriteGenRef.current += 1;
          setActiveGoal(updatedGoal);
          void refreshSavingsMovements();
          try {
            await syncServerBudgetAndGoal(effectiveToday);
          } catch (syncErr) {
            // Allocation succeeded; keep reserve/daily budget coherent without double-counting
            // and surface a non-blocking sync notice.
            if (serverBudgetAnchor) {
              const nextReserved =
                serverBudgetAnchor.summary.savings_reserved -
                Math.min(amountVnd, serverBudgetAnchor.summary.savings_reserved);
              const nextProtected =
                serverBudgetAnchor.summary.unpaid_commitments +
                updatedGoal.allocated_amount +
                nextReserved;
              setServerBudgetAnchor({
                ...serverBudgetAnchor,
                summary: {
                  ...serverBudgetAnchor.summary,
                  savings_allocated: updatedGoal.allocated_amount,
                  savings_reserved: nextReserved,
                  protected: nextProtected,
                  safe_to_spend: Math.max(0, currentCash - nextProtected),
                },
              });
              setDailyBudgetLimit(
                computeDailyAllowance({
                  cash: currentCash,
                  protectedFunds: nextProtected,
                  spentToday: serverBudgetAnchor.summary.spent_today,
                  daysRemaining: Math.max(1, serverBudgetAnchor.summary.days_remaining),
                })
              );
            }
            setBudgetSyncError(
              isApiError(syncErr)
                ? syncErr.userMessage
                : 'Đã đút heo nhưng chưa đồng bộ lại ngân sách. Nhấn Thử lại để cập nhật.'
            );
            applyGoalProfile(
              updatedGoal,
              serverBudgetAnchor?.summary.cash ?? currentCash,
              serverBudgetAnchor?.summary.unpaid_commitments ?? currentCommitments
            );
          }
          return { ok: true, goal: updatedGoal, persistedToApi: true };
        } catch (err) {
          return {
            ok: false,
            error: isApiError(err)
              ? err.userMessage
              : err instanceof Error && err.message
                ? err.message
                : 'Không thể đút heo lúc này. Vui lòng thử lại.',
          };
        }
      }

      if (savingsMovements?.some(({ id }) => id === key)) {
        return { ok: true, goal: activeGoal, persistedToApi: false };
      }
      const nextAllocated = currentAllocated + amountVnd;
      const localGoal = buildLocalGoalResponse({
        id: activeGoal.id,
        title: activeGoal.title,
        targetVnd: activeGoal.target_amount,
        deadline: activeGoal.deadline,
        allocatedAmount: nextAllocated,
        today: effectiveToday,
        createdAt: activeGoal.created_at,
      });
      const nextDailyBudget = computeDailyAllowance({
        cash: currentCash,
        protectedFunds: localUnpaidCommitments + nextAllocated,
        spentToday: computeExpenseForDate(allTransactionsRef.current, effectiveToday),
        daysRemaining: daysLeftInFinancialMonth(effectiveToday, payday),
      });

      profileWriteGenRef.current += 1;
      setActiveGoal(localGoal);
      setDailyBudgetLimit(nextDailyBudget);
      setOnboardingProfile((prev) =>
        prev
          ? {
              ...prev,
              goal: { ...prev.goal, initialSavedVnd: nextAllocated },
            }
          : prev
      );
      addLocalMovement({
        id: key, kind: 'deposit', amount: amountVnd, reason: null, balance_after: nextAllocated,
        goal_title: activeGoal.title, date: movementDate ?? effectiveToday,
      });
      return { ok: true, goal: localGoal, persistedToApi: false };
    },
    [
      activeGoal,
      addLocalMovement,
      applyGoalProfile,
      auth,
      balanceBeforeRecordedExpenses,
      isApiSessionReady,
      isBudgetReadOnly,
      localUnpaidCommitments,
      payday,
      referenceToday,
      refreshSavingsMovements,
      savingsMovements,
      serverBudgetAnchor,
      syncServerBudgetAndGoal,
    ]
  );

  const withdrawFromActiveGoal = useCallback(
    async (
      amountVnd: number,
      reason: string,
      today?: string,
      key: string = newMovementKey()
    ): Promise<GoalMutationResult> => {
      const effectiveToday = today ?? referenceToday;
      const cleanReason = reason.trim().slice(0, MAX_WITHDRAWAL_REASON_LENGTH);
      if (!activeGoal) return { ok: false, error: 'Chưa có mục tiêu tiết kiệm đang hoạt động.' };
      if (!Number.isSafeInteger(amountVnd) || amountVnd <= 0) {
        return { ok: false, error: 'Nhập số tiền rút hợp lệ (số nguyên dương VND).' };
      }
      if (cleanReason.length < MIN_WITHDRAWAL_REASON_LENGTH) {
        return { ok: false, error: 'Nhập lý do rút tiền để sau này bạn xem lại được.' };
      }
      if (amountVnd > activeGoal.allocated_amount) {
        return { ok: false, error: `Trong heo chỉ còn ${formatVND(activeGoal.allocated_amount)}.` };
      }

      if (auth?.isApiConfigured) {
        if (!isApiSessionReady) {
          return { ok: false, error: 'Phiên đăng nhập chưa sẵn sàng. Vui lòng đăng nhập lại trước khi rút tiền.' };
        }
        if (isBudgetReadOnly) return { ok: false, error: BUDGET_READ_ONLY_MESSAGE };
        let updatedGoal: GoalResponse;
        try {
          updatedGoal = await auth.apiClient.withdrawFromGoal(
            { amount: amountVnd, reason: cleanReason, idempotency_key: key },
            effectiveToday
          );
        } catch (err) {
          return {
            ok: false,
            error: isApiError(err) ? err.userMessage : 'Không thể rút tiền lúc này. Vui lòng thử lại.',
          };
        }
        profileWriteGenRef.current += 1;
        setActiveGoal(updatedGoal);
        void refreshSavingsMovements();
        try {
          await syncServerBudgetAndGoal(effectiveToday);
        } catch {
          // The money is out; until the budget is read again, writing stays off.
          setBudgetSyncError('Đã rút tiền nhưng chưa đồng bộ lại ngân sách. Nhấn Thử lại để cập nhật.');
        }
        return { ok: true, goal: updatedGoal, persistedToApi: true };
      }

      if (savingsMovements?.some(({ id }) => id === key)) {
        return { ok: true, goal: activeGoal, persistedToApi: false };
      }
      const nextAllocated = activeGoal.allocated_amount - amountVnd;
      const localGoal = buildLocalGoalResponse({
        id: activeGoal.id,
        title: activeGoal.title,
        targetVnd: activeGoal.target_amount,
        deadline: activeGoal.deadline,
        allocatedAmount: nextAllocated,
        today: effectiveToday,
        createdAt: activeGoal.created_at,
      });
      profileWriteGenRef.current += 1;
      setActiveGoal(localGoal);
      setDailyBudgetLimit(
        computeDailyAllowance({
          cash: balanceBeforeRecordedExpenses + computeNetCashDelta(allTransactionsRef.current),
          protectedFunds: localUnpaidCommitments + nextAllocated,
          spentToday: computeExpenseForDate(allTransactionsRef.current, effectiveToday),
          daysRemaining: daysLeftInFinancialMonth(effectiveToday, payday),
        })
      );
      setOnboardingProfile((prev) =>
        prev ? { ...prev, goal: { ...prev.goal, initialSavedVnd: nextAllocated } } : prev
      );
      addLocalMovement({
        id: key, kind: 'withdrawal', amount: amountVnd, reason: cleanReason, balance_after: nextAllocated,
        goal_title: activeGoal.title, date: effectiveToday,
      });
      return { ok: true, goal: localGoal, persistedToApi: false };
    },
    [
      activeGoal,
      addLocalMovement,
      auth,
      balanceBeforeRecordedExpenses,
      isApiSessionReady,
      isBudgetReadOnly,
      localUnpaidCommitments,
      payday,
      referenceToday,
      refreshSavingsMovements,
      savingsMovements,
      syncServerBudgetAndGoal,
    ]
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
        idempotencyKey = targetDraft.idempotencyKey?.trim() || `ai-draft-${targetDraft.draftId}`;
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

          if (targetDraft.source === 'notification') {
            void dismissNotificationCaptureTrayDraft(targetDraft.draftId).catch(() => {});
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

      const deletedTx = allTransactionsRef.current.find((tx) => tx.id === id);
      const nextLocalTransactions = allTransactionsRef.current.filter((tx) => tx.id !== id);
      removeTxTimeOverride(id);
      ledgerMutationSeqRef.current += 1;
      setLedger((previous) => ({
        ...previous,
        transactions: previous.transactions.filter((tx) => tx.id !== id),
      }));
      // API mode refreshes the authoritative budget via runDeleteRefresh below.
      if (!auth?.isApiConfigured && deletedTx && isIncomeTransaction(deletedTx)) {
        recomputeDailyBudgetForTransactions(nextLocalTransactions);
      }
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
              setServerBudgetAnchor({
                summary: summaryResult.data,
                netCashDeltaAtFetch: computeNetCashDelta(allTransactionsRef.current),
                todayExpenseAtFetch: computeExpenseForDate(
                  allTransactionsRef.current,
                  referenceToday
                ),
              });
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
              setServerBudgetAnchor({
                summary: summaryResult.data,
                netCashDeltaAtFetch: computeNetCashDelta(mappedAll),
                todayExpenseAtFetch: computeExpenseForDate(mappedAll, referenceToday),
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
    [auth, isApiSessionReady, reconcileBalance, recomputeDailyBudgetForTransactions, referenceToday]
  );

  // Recorded balance may go negative when spending exceeds current funds.
  const availableBalance = useMemo(
    () => balanceBeforeRecordedExpenses + computeNetCashDelta(allTransactions),
    [balanceBeforeRecordedExpenses, allTransactions]
  );

  const financialMonth = useMemo(() => financialMonthOf(referenceToday, payday), [payday, referenceToday]);
  // Without a server the allowance is always worked out from the ledger of this moment, so a new day,
  // an entry for an earlier day, or a changed bill can never leave an old number behind.
  const isLocalBudget = !auth?.isApiConfigured && (savedLedger !== null || onboardingProfile !== null);
  const localAllowance = computeDailyAllowance({
    cash: availableBalance,
    protectedFunds: localUnpaidCommitments + (activeGoal?.allocated_amount ?? 0),
    spentToday: computeExpenseForDate(allTransactions, referenceToday),
    daysRemaining: daysLeftInFinancialMonth(referenceToday, payday),
  });

  // Live budget metrics shared across Piggy Bank, Stats, and Onboarding
  const calculatedDailyBudget = isLocalBudget ? localAllowance : Math.max(0, dailyBudgetLimit);
  const usualDailyBudget = dailySpendTargetVnd ?? calculatedDailyBudget;
  const todayLimitVnd = dayLimits[referenceToday] ?? null;
  const chosenDailyBudget = todayLimitVnd ?? usualDailyBudget;
  const getDailyLimit = useCallback(
    (date: string) => dayLimits[date] ?? (date < referenceToday ? pastLimits[date] : undefined) ?? usualDailyBudget,
    [dayLimits, pastLimits, referenceToday, usualDailyBudget]
  );
  const derivedBudget = useMemo(() => {
    /** With a limit for today only, what today may still use is set aside before the other days share the rest. */
    const spreadOverLaterDays = (safeToSpend: number, remainingToday: number, laterDays: number) => {
      const heldForToday = todayLimitVnd === null ? 0 : Math.max(0, remainingToday);
      return laterDays > 0 ? Math.max(0, Math.floor((safeToSpend - heldForToday) / laterDays)) : 0;
    };
    const todayExpense = computeExpenseForDate(allTransactions, referenceToday);
    if (serverBudgetAnchor !== null) {
      const deltaSpentToday = todayExpense - serverBudgetAnchor.todayExpenseAtFetch;
      const nextUnpaidCommitments = serverBudgetAnchor.summary.unpaid_commitments;
      const nextSavingsAllocated =
        activeGoal?.allocated_amount ?? serverBudgetAnchor.summary.savings_allocated;
      const nextSavingsReserved = serverBudgetAnchor.summary.savings_reserved;
      const nextProtectedFunds =
        nextUnpaidCommitments + nextSavingsAllocated + nextSavingsReserved;
      const nextSpentToday = Math.max(
        0,
        serverBudgetAnchor.summary.spent_today + deltaSpentToday
      );
      const discretionaryRaw = availableBalance - nextProtectedFunds;
      const nextSafeToSpend = Math.max(0, discretionaryRaw);
      const nextShortfall = Math.max(0, -discretionaryRaw);
      const effectiveDays = Math.max(1, serverBudgetAnchor.summary.days_remaining);
      const nextDailyBudgetLimit = chosenDailyBudget;
      const nextRemainingToday = nextDailyBudgetLimit - nextSpentToday;
      const isOverspentToday = nextRemainingToday < 0;
      const subsequentDays = Math.max(0, effectiveDays - 1);
      const summary: BudgetSummaryResponse = {
        ...serverBudgetAnchor.summary,
        cash: availableBalance,
        unpaid_commitments: nextUnpaidCommitments,
        savings_allocated: nextSavingsAllocated,
        savings_reserved: nextSavingsReserved,
        protected: nextProtectedFunds,
        safe_to_spend: nextSafeToSpend,
        funding_shortfall: nextShortfall,
        daily_budget: nextDailyBudgetLimit,
        spent_today: nextSpentToday,
        remaining_today: nextRemainingToday,
        is_overspent_today: isOverspentToday,
        overspent_amount_today: isOverspentToday ? Math.abs(nextRemainingToday) : 0,
        subsequent_daily_budget: spreadOverLaterDays(nextSafeToSpend, nextRemainingToday, subsequentDays),
        is_period_exhausted: nextSafeToSpend <= 0,
      };
      return {
        unpaidCommitments: nextUnpaidCommitments,
        savingsAllocated: nextSavingsAllocated,
        savingsReserved: nextSavingsReserved,
        protectedFunds: nextProtectedFunds,
        spentToday: nextSpentToday,
        safeToSpend: nextSafeToSpend,
        remainingBalance: discretionaryRaw,
        effectiveDailyBudgetLimit: nextDailyBudgetLimit,
        budgetSummary: summary,
      };
    }

    const nextUnpaidCommitments = localUnpaidCommitments;
    const nextSavingsAllocated = activeGoal?.allocated_amount ?? 0;
    const nextSavingsReserved = 0;
    const nextProtectedFunds =
      nextUnpaidCommitments + nextSavingsAllocated + nextSavingsReserved;
    const discretionaryRaw = availableBalance - nextProtectedFunds;
    const nextSafeToSpend = Math.max(0, discretionaryRaw);
    const nextShortfall = Math.max(0, -discretionaryRaw);
    const effectiveDays = daysLeftInFinancialMonth(referenceToday, payday);
    const nextDailyBudgetLimit = chosenDailyBudget;
    const nextRemainingToday = nextDailyBudgetLimit - todayExpense;
    const isOverspentToday = nextRemainingToday < 0;
    const subsequentDays = Math.max(0, effectiveDays - 1);
    const summary: BudgetSummaryResponse = {
      cash: availableBalance,
      total_income: allTransactions
        .filter((tx) => isIncomeTransaction(tx))
        .reduce((sum, tx) => sum + tx.amount, 0),
      total_expense: allTransactions
        .filter((tx) => !isIncomeTransaction(tx))
        .reduce((sum, tx) => sum + tx.amount, 0),
      unpaid_commitments: nextUnpaidCommitments,
      savings_allocated: nextSavingsAllocated,
      savings_reserved: nextSavingsReserved,
      protected: nextProtectedFunds,
      safe_to_spend: nextSafeToSpend,
      funding_shortfall: nextShortfall,
      days_remaining: effectiveDays,
      payday,
      daily_budget: nextDailyBudgetLimit,
      spent_today: todayExpense,
      remaining_today: nextRemainingToday,
      is_overspent_today: isOverspentToday,
      overspent_amount_today: isOverspentToday ? Math.abs(nextRemainingToday) : 0,
      subsequent_daily_budget: spreadOverLaterDays(nextSafeToSpend, nextRemainingToday, subsequentDays),
      is_period_exhausted: nextSafeToSpend <= 0,
      engine: 'local',
    };
    return {
      unpaidCommitments: nextUnpaidCommitments,
      savingsAllocated: nextSavingsAllocated,
      savingsReserved: nextSavingsReserved,
      protectedFunds: nextProtectedFunds,
      spentToday: todayExpense,
      safeToSpend: nextSafeToSpend,
      remainingBalance: discretionaryRaw,
      effectiveDailyBudgetLimit: nextDailyBudgetLimit,
      budgetSummary: isBudgetAvailable ? summary : null,
    };
  }, [
    activeGoal?.allocated_amount,
    allTransactions,
    availableBalance,
    chosenDailyBudget,
    isBudgetAvailable,
    localUnpaidCommitments,
    payday,
    referenceToday,
    serverBudgetAnchor,
    todayLimitVnd,
  ]);

  const effectiveDailyBudgetLimit = derivedBudget.effectiveDailyBudgetLimit;

  // Daily summaries dynamically generated for the active year and month
  const dailySummaries = useMemo(() => {
    return generateMonthSummaries(activeYear, activeMonth, allTransactions, getDailyLimit);
  }, [activeYear, activeMonth, allTransactions, getDailyLimit]);

  // Totals of the financial month that belongs to the month shown in the calendar
  const monthlySummary = useMemo(() => {
    const now = parseIsoDate(referenceToday);
    const shift = activeYear * 12 + activeMonth - (now.year * 12 + now.month);
    const cycle = financialMonthOf(referenceToday, payday, shift);
    // Pay and bills of this financial month count from its first day; earlier ones are in the ledger.
    const upcoming = (kind: TransactionKind) => (shift === 0 ? upcomingFixedVnd(plans, cycle, kind) : 0);
    return derivePeriodSummary(activeYear, activeMonth, cycle, allTransactions, getDailyLimit, {
      spentVnd: upcoming('expense'),
      incomeVnd: upcoming('income'),
    });
  }, [activeYear, activeMonth, allTransactions, getDailyLimit, payday, plans, referenceToday]);

  const getSummaryForDate = useCallback(
    (date: string): DailyExpenseSummary => {
      if (dailySummaries[date]) {
        return dailySummaries[date];
      }
      const dayTxs = allTransactions.filter((tx) => tx.date === date);
      return buildDailyExpenseSummary(date, dayTxs, getDailyLimit(date));
    },
    [dailySummaries, allTransactions, getDailyLimit]
  );

  const remainingTodayBudget = useMemo(() => {
    return getDailyLimit(selectedDate) - getSummaryForDate(selectedDate).totalSpent;
  }, [getDailyLimit, getSummaryForDate, selectedDate]);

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
      dailyBudgetLimit: effectiveDailyBudgetLimit,
      calculatedDailyBudget,
      dailySpendTargetVnd,
      todayLimitVnd,
      getDailyLimit,
      remainingTodayBudget,
      activeGoal,
      budgetSummary: derivedBudget.budgetSummary,
      safeToSpend: derivedBudget.safeToSpend,
      protectedFunds: derivedBudget.protectedFunds,
      savingsAllocated: derivedBudget.savingsAllocated,
      savingsReserved: derivedBudget.savingsReserved,
      unpaidCommitments: derivedBudget.unpaidCommitments,
      spentToday: derivedBudget.spentToday,
      isOfflineFallback,
      budgetSyncError,
      isBudgetAvailable,
      isBudgetReadOnly,
      isHydratingBudget,
      refreshBudgetAndGoal,
      saveActiveGoal,
      allocateToActiveGoal,
      withdrawFromActiveGoal,
      savingsMovements,
      refreshSavingsMovements,
      savingsHistoryError,
      onboardingProfile,
      applyOnboardingProfile,
      syncFixedBudget,
      remainingBalance: derivedBudget.remainingBalance,
      payday,
      financialMonth,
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
    effectiveDailyBudgetLimit,
    calculatedDailyBudget,
    dailySpendTargetVnd,
    todayLimitVnd,
    getDailyLimit,
    remainingTodayBudget,
    activeGoal,
    derivedBudget,
    isOfflineFallback,
    budgetSyncError,
    isBudgetAvailable,
    isBudgetReadOnly,
    isHydratingBudget,
    refreshBudgetAndGoal,
    saveActiveGoal,
    allocateToActiveGoal,
    withdrawFromActiveGoal,
    savingsMovements,
    refreshSavingsMovements,
    savingsHistoryError,
    onboardingProfile,
    applyOnboardingProfile,
    syncFixedBudget,
    payday,
    financialMonth,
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
