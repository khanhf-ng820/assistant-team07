import {
  type AssistantSnapshotResponse,
  type AuthIdentity,
  type BudgetConfigRequest,
  type BudgetConfigResponse,
  type BudgetSummaryQuery,
  type BudgetSummaryResponse,
  type ChatConsentRequest,
  type ChatMessageRequest,
  type ChatTurnResponse,
  type ClearVerificationResponse,
  type ForwardingAliasResponse,
  type PendingCaptureListResponse,
  type PendingCaptureResponse,
  type PendingCaptureReviewRequest,
  type PendingCaptureReviewResponse,
  type GoalAllocationRequest,
  type GoalWithdrawalRequest,
  type SavingsMovementResponse,
  type GoalCreate,
  type GoalResponse,
  type GoalUpdate,
  type HabitSuggestionResponse,
  type HealthResponse,
  type ItemizedStatsResponse,
  type ReceiptOcrDraft,
  type JobName,
  type JobStatusResponse,
  type ProactiveTriggerListResponse,
  type ReadinessResponse,
  type ReportPeriod,
  type SpendingCoachRequest,
  type SpendingCoachResponse,
  type SpendingReportQuery,
  type ScheduledJobRunResponse,
  type SpendingReportResponse,
  type TransactionCreate,
  type TransactionListQuery,
  type TransactionListResponse,
  type TransactionResponse,
  type TransportAutocompleteResponse,
  type TransportPlaceDetail,
  type TransportRecommendRequest,
  type TransportRecommendResponse,
  type TriggerDismissResponse,
  type VoiceCaptureDraft,
  type VoiceCaptureRequest,
  parseAssistantSnapshotResponse,
  parseAuthIdentity,
  parseBudgetConfigResponse,
  parseBudgetSummary,
  parseChatTurn,
  parseClearVerificationResponse,
  parseForwardingAliasResponse,
  parsePendingCaptureListResponse,
  parsePendingCaptureResponse,
  parsePendingCaptureReviewResponse,
  parseGoal,
  parseGoalList,
  parseSavingsMovements,
  parseHabitSuggestion,
  parseHealthResponse,
  parseItemizedStatsResponse,
  parseReceiptOcrDraft,
  parseJobStatusResponse,
  parseProactiveTriggerListResponse,
  parseReadinessResponse,
  parseScheduledJobRunResponse,
  parseSpendingCoach,
  parseSpendingReport,
  parseTransaction,
  parseTransactionList,
  parseTransportAutocompleteResponse,
  parseTransportPlaceDetail,
  parseTransportRecommendResponse,
  parseTriggerDismissResponse,
  parseVoiceCaptureDraft,
} from '../api/contracts';
import {
  ApiError,
  createAbortedError,
  createStorageError,
  isApiError,
  isOfflineFallbackError,
  localizeTransportError,
  normalizeHttpError,
} from '../api/errors';
import {
  type HttpMethod,
  type HttpResponse,
  type HttpTransport,
  createFetchTransport,
} from '../api/transport';
import { createSecureSessionStorage } from '../auth/storage';
import { createSupabaseAuthGateway } from '../auth/supabaseAuth';
import type {
  AuthGateway,
  AuthSession,
  AuthStatus,
  SessionStorage,
  StudentIdentity,
} from '../auth/types';
import { clearNotificationCaptureNativeState } from '../../modules/notification-capture/src';
import { type RawMobileEnv, resolveMobileConfig } from '../config';

const DEFAULT_TIMEOUT_MS = 10_000;
const HEALTH_TIMEOUT_MS = 5_000;
const RECEIPT_TIMEOUT_MS = 30_000;
const VOICE_CAPTURE_TIMEOUT_MS = 25_000;
const REPORT_TIMEOUT_MS = 20_000;
const CHAT_TIMEOUT_MS = 120_000;
const REFRESH_LEEWAY_SECONDS = 30;

export interface RequestOptions {
  readonly signal?: AbortSignal;
}

export interface FallbackReadOptions extends RequestOptions {
  /** Defaults to true. Set false to require a live response with no Offline Fallback. */
  readonly allowOfflineFallback?: boolean;
}

export type ReadResult<T> =
  | { readonly data: T; readonly fromCache: false; readonly ledgerRevision?: number }
  | {
      readonly data: T;
      readonly fromCache: true;
      readonly cachedAt: number;
      readonly ledgerRevision?: number;
      readonly error: ApiError;
    };

export interface CarentaApiClient {
  checkHealth: (options?: RequestOptions) => Promise<HealthResponse>;
  getAuthMe: (options?: RequestOptions) => Promise<AuthIdentity>;
  extractReceipt: (imageBase64: string, options?: RequestOptions) => Promise<ReceiptOcrDraft>;
  getBudgetSummary: (
    query?: BudgetSummaryQuery,
    options?: FallbackReadOptions
  ) => Promise<ReadResult<BudgetSummaryResponse>>;
  getSpendingReport: (
    query?: SpendingReportQuery,
    options?: FallbackReadOptions
  ) => Promise<ReadResult<SpendingReportResponse>>;
  /** Asks AI whether a reminder is worth sending. Nothing is written. */
  judgeSpending: (payload: SpendingCoachRequest, options?: RequestOptions) => Promise<SpendingCoachResponse>;
  configureBudget: (
    payload: BudgetConfigRequest,
    options?: RequestOptions
  ) => Promise<BudgetConfigResponse>;
  listTransactions: (
    query?: TransactionListQuery,
    options?: FallbackReadOptions
  ) => Promise<ReadResult<TransactionListResponse>>;
  createTransaction: (
    payload: TransactionCreate,
    options?: RequestOptions
  ) => Promise<TransactionResponse>;
  getTransaction: (id: string, options?: RequestOptions) => Promise<TransactionResponse>;
  deleteTransaction: (id: string, options?: RequestOptions) => Promise<void>;
  getHabitSuggestion: (options?: RequestOptions) => Promise<HabitSuggestionResponse>;
  confirmHabit: (id: string, options?: RequestOptions) => Promise<TransactionResponse>;
  dismissHabit: (id: string, options?: RequestOptions) => Promise<HabitSuggestionResponse>;
  listGoals: (today?: string, options?: RequestOptions) => Promise<GoalResponse[]>;
  createGoal: (
    payload: GoalCreate,
    today?: string,
    options?: RequestOptions
  ) => Promise<GoalResponse>;
  getActiveGoal: (
    today?: string,
    options?: FallbackReadOptions
  ) => Promise<ReadResult<GoalResponse>>;
  setActiveGoal: (
    payload: GoalCreate,
    today?: string,
    options?: RequestOptions
  ) => Promise<GoalResponse>;
  updateActiveGoal: (
    payload: GoalUpdate,
    today?: string,
    options?: RequestOptions
  ) => Promise<GoalResponse>;
  allocateToActiveGoal: (
    payload: GoalAllocationRequest,
    today?: string,
    options?: RequestOptions
  ) => Promise<GoalResponse>;
  withdrawFromGoal: (
    payload: GoalWithdrawalRequest,
    today?: string,
    options?: RequestOptions
  ) => Promise<GoalResponse>;
  listSavingsMovements: (options?: RequestOptions) => Promise<SavingsMovementResponse[]>;
  getAssistantSnapshot: (
    options?: FallbackReadOptions
  ) => Promise<ReadResult<AssistantSnapshotResponse>>;
  sendChatMessage: (payload: ChatMessageRequest, options?: RequestOptions) => Promise<ChatTurnResponse>;
  resolveChatConsent: (payload: ChatConsentRequest, options?: RequestOptions) => Promise<ChatTurnResponse>;
  closeChat: (conversationId: string, options?: RequestOptions) => Promise<void>;
  listProactiveTriggers: (
    options?: FallbackReadOptions
  ) => Promise<ReadResult<ProactiveTriggerListResponse>>;
  dismissProactiveTrigger: (
    triggerId: string,
    options?: RequestOptions
  ) => Promise<TriggerDismissResponse>;
  runAssistantJob: (
    jobName: JobName,
    options?: RequestOptions
  ) => Promise<ScheduledJobRunResponse>;
  getJobStatus: (options?: RequestOptions) => Promise<JobStatusResponse>;
  checkReadiness: (options?: RequestOptions) => Promise<ReadinessResponse>;
  parseVoiceCapture: (
    payload: VoiceCaptureRequest,
    options?: RequestOptions
  ) => Promise<VoiceCaptureDraft>;
  recommendTransport: (
    payload: TransportRecommendRequest,
    options?: RequestOptions
  ) => Promise<TransportRecommendResponse>;
  autocompleteTransportPlaces: (
    query: string,
    options?: RequestOptions
  ) => Promise<TransportAutocompleteResponse>;
  getTransportPlaceDetail: (
    refId: string,
    options?: RequestOptions
  ) => Promise<TransportPlaceDetail>;
  getForwardingAlias: (options?: RequestOptions) => Promise<ForwardingAliasResponse>;
  regenerateForwardingAlias: (options?: RequestOptions) => Promise<ForwardingAliasResponse>;
  clearForwardingVerification: (options?: RequestOptions) => Promise<ClearVerificationResponse>;
  listPendingCaptures: (options?: RequestOptions) => Promise<PendingCaptureListResponse>;
  reviewPendingCapture: (
    captureId: string,
    payload: PendingCaptureReviewRequest,
    options?: RequestOptions
  ) => Promise<PendingCaptureReviewResponse>;
  triggerSampleTestOrder: (options?: RequestOptions) => Promise<PendingCaptureResponse>;
  getItemizedStats: (
    query?: {
      readonly period?: ReportPeriod;
      readonly today?: string;
      readonly start_date?: string;
      readonly end_date?: string;
    },
    options?: RequestOptions
  ) => Promise<ItemizedStatsResponse>;
}

export type RuntimeAuthMode =
  | { readonly kind: 'local_dev' }
  | { readonly kind: 'misconfigured'; readonly error: string }
  | {
      readonly kind: 'authenticated';
      readonly storage: SessionStorage;
      readonly authGateway: AuthGateway;
    };

export interface CarentaRuntimeOptions {
  readonly apiBaseUrl?: string;
  readonly authMode: RuntimeAuthMode;
  readonly httpTransport?: HttpTransport;
  readonly timeoutMs?: number;
  readonly now?: () => number;
  readonly generateRequestId?: () => string;
  readonly clearNotificationCaptureState?: () => Promise<unknown>;
}

/** Secret-free view of Auth Session state exposed to UI subscribers. */
export interface AuthSnapshot {
  readonly status: AuthStatus;
  readonly student: StudentIdentity | null;
  readonly error: string | null;
  readonly isApiConfigured: boolean;
  readonly apiBaseUrl?: string | null;
  readonly canRetryRestore: boolean;
}

export interface CarentaRuntime {
  getSnapshot: () => AuthSnapshot;
  subscribe: (listener: () => void) => () => void;
  restore: (options?: { readonly force?: boolean }) => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  readonly apiClient: CarentaApiClient;
}

type RefreshOutcome =
  | { readonly ok: true; readonly session: AuthSession }
  | { readonly ok: false; readonly error: unknown; readonly retryable: boolean };

function defaultRequestId(): string {
  return `mob-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function buildQuery(params: Record<string, string | number | undefined>): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') {
      parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
    }
  }
  return parts.length > 0 ? `?${parts.join('&')}` : '';
}

function sameStudent(a: StudentIdentity | null, b: StudentIdentity | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.id === b.id && a.email === b.email && a.role === b.role;
}

export function createCarentaRuntime(options: CarentaRuntimeOptions): CarentaRuntime {
  const cleanBaseUrl = options.apiBaseUrl?.trim().replace(/\/+$/, '') || undefined;
  const isApiConfigured = Boolean(cleanBaseUrl);
  const transport = options.httpTransport ?? createFetchTransport();
  const defaultTimeout = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const nowMs = options.now ?? Date.now;
  const nextRequestId = options.generateRequestId ?? defaultRequestId;
  const clearNativeState =
    options.clearNotificationCaptureState ?? clearNotificationCaptureNativeState;

  const initialStatus: AuthStatus =
    options.authMode.kind === 'local_dev'
      ? 'local_dev'
      : options.authMode.kind === 'misconfigured'
        ? 'signed_out'
        : 'restoring';
  const initialError =
    options.authMode.kind === 'misconfigured' ? options.authMode.error : null;

  let snapshot: AuthSnapshot = {
    status: initialStatus,
    student: null,
    error: initialError,
    isApiConfigured,
    apiBaseUrl: cleanBaseUrl ?? null,
    canRetryRestore: false,
  };

  let currentSession: AuthSession | null = null;
  let sessionEpoch = 0;
  let restoreSettled = options.authMode.kind !== 'authenticated';
  let pendingRestore: Promise<void> | null = null;
  let pendingRefresh: { epoch: number; promise: Promise<RefreshOutcome> } | null = null;
  let storageQueue: Promise<void> = Promise.resolve();

  const listeners = new Set<() => void>();
  const offlineCache = new Map<
    string,
    { data: unknown; cachedAt: number; ledgerRevision?: number }
  >();
  let ledgerCacheGeneration = 0;

  function invalidateLedgerCache(): void {
    ledgerCacheGeneration += 1;
    const scope = getCacheScope();
    if (!scope) {
      return;
    }
    const prefix = `${scope}::`;
    for (const key of [...offlineCache.keys()]) {
      if (
        key.startsWith(`${prefix}budget:summary:`) ||
        key.startsWith(`${prefix}goal:active:`) ||
        key.startsWith(`${prefix}transactions:list:`) ||
        key.startsWith(`${prefix}reports:`) ||
        key.startsWith(`${prefix}assistant:`)
      ) {
        offlineCache.delete(key);
      }
    }
  }

  function commitSnapshot(next: Omit<AuthSnapshot, 'isApiConfigured' | 'apiBaseUrl'>): void {
    if (
      snapshot.status === next.status &&
      snapshot.error === next.error &&
      snapshot.canRetryRestore === next.canRetryRestore &&
      sameStudent(snapshot.student, next.student)
    ) {
      return;
    }
    snapshot = {
      status: next.status,
      student: next.student ? { ...next.student } : null,
      error: next.error,
      isApiConfigured,
      apiBaseUrl: cleanBaseUrl ?? null,
      canRetryRestore: next.canRetryRestore,
    };
    for (const listener of [...listeners]) {
      listener();
    }
  }

  async function clearNativeNotificationCaptureStateBestEffort(): Promise<void> {
    try {
      await clearNativeState();
    } catch {
      // Best-effort so native cleanup never blocks sign-out or session revocation.
    }
  }

  function readStorageSerialized(): Promise<AuthSession | null> {
    if (options.authMode.kind !== 'authenticated') return Promise.resolve(null);
    const storage = options.authMode.storage;
    const task = storageQueue.then(() => storage.getSession());
    storageQueue = task.then(() => undefined, () => undefined);
    return task;
  }

  function persistSessionGuarded(session: AuthSession, expectedEpoch: number): Promise<void> {
    if (options.authMode.kind !== 'authenticated') return Promise.resolve();
    const storage = options.authMode.storage;
    const task = storageQueue.then(async () => {
      if (sessionEpoch !== expectedEpoch) return;
      await storage.setSession(session);
    });
    storageQueue = task.catch(() => {});
    return task;
  }

  function clearStorageSerialized(): Promise<void> {
    if (options.authMode.kind !== 'authenticated') return Promise.resolve();
    const storage = options.authMode.storage;
    const task = storageQueue.then(async () => {
      try {
        await storage.clearSession();
      } catch (err) {
        if (isApiError(err) && err.code === 'STORAGE_CLEAR_FAILED') {
          throw err;
        }
        throw createStorageError('STORAGE_CLEAR_FAILED', err);
      }
    });
    storageQueue = task.catch(() => {});
    return task;
  }

  function getCacheScope(): string | null {
    if (currentSession) {
      return `${currentSession.user.id}::${sessionEpoch}`;
    }
    if (options.authMode.kind === 'local_dev') {
      return `local-dev::${sessionEpoch}`;
    }
    return null;
  }

  function runSingleFlightRefresh(
    refreshToken: string,
    expectedEpoch: number
  ): Promise<RefreshOutcome> {
    if (options.authMode.kind !== 'authenticated') {
      return Promise.resolve({
        ok: false,
        error: new ApiError({
          code: 'AUTH_REQUIRED',
          message: 'Authentication is not active.',
          retryable: false,
        }),
        retryable: false,
      });
    }

    if (pendingRefresh && pendingRefresh.epoch === expectedEpoch) {
      return pendingRefresh.promise;
    }

    const authGateway = options.authMode.authGateway;
    const promise: Promise<RefreshOutcome> = (async () => {
      try {
        const refreshed = await authGateway.refreshSession(refreshToken);
        if (sessionEpoch !== expectedEpoch) {
          return {
            ok: false,
            error: new ApiError({
              code: 'ABORTED',
              message: 'Session epoch changed during refresh.',
              retryable: false,
            }),
            retryable: false,
          };
        }

        let targetEpoch = expectedEpoch;
        if (currentSession && refreshed.user.id !== currentSession.user.id) {
          sessionEpoch += 1;
          targetEpoch = sessionEpoch;
          offlineCache.clear();
        }

        await persistSessionGuarded(refreshed, targetEpoch);
        if (sessionEpoch !== targetEpoch) {
          return {
            ok: false,
            error: new ApiError({
              code: 'ABORTED',
              message: 'Session signed out before refresh persisted.',
              retryable: false,
            }),
            retryable: false,
          };
        }

        currentSession = refreshed;
        commitSnapshot({
          status: 'authenticated',
          student: refreshed.user,
          error: null,
          canRetryRestore: false,
        });
        return { ok: true, session: refreshed };
      } catch (err) {
        return {
          ok: false,
          error: err,
          retryable: isApiError(err) && err.retryable,
        };
      }
    })();

    const tracker = { epoch: expectedEpoch, promise };
    pendingRefresh = tracker;
    return promise.finally(() => {
      if (pendingRefresh === tracker) {
        pendingRefresh = null;
      }
    });
  }

  function deferRestoreRetry(message: string): void {
    restoreSettled = false;
    commitSnapshot({
      status: 'signed_out',
      student: null,
      error: message,
      canRetryRestore: true,
    });
  }

  function asStorageClearError(err: unknown): ApiError {
    return isApiError(err) && err.code === 'STORAGE_CLEAR_FAILED'
      ? err
      : createStorageError('STORAGE_CLEAR_FAILED', err);
  }

  async function resetFailedRestore(): Promise<void> {
    sessionEpoch += 1;
    offlineCache.clear();
    try {
      await clearStorageSerialized();
      await clearNativeNotificationCaptureStateBestEffort();
      restoreSettled = true;
      commitSnapshot({
        status: 'signed_out',
        student: null,
        error: null,
        canRetryRestore: false,
      });
    } catch (err) {
      deferRestoreRetry(asStorageClearError(err).userMessage);
    }
  }

  async function restore(restoreOptions?: { readonly force?: boolean }): Promise<void> {
    if (options.authMode.kind !== 'authenticated') {
      return;
    }
    if (pendingRestore) {
      return pendingRestore;
    }
    if (restoreSettled && !restoreOptions?.force) {
      return;
    }

    const epochAtStart = sessionEpoch;

    if (restoreOptions?.force) {
      commitSnapshot({
        status: 'restoring',
        student: null,
        error: null,
        canRetryRestore: false,
      });
    }

    const task = (async () => {
      try {
        const stored = await readStorageSerialized();
        if (sessionEpoch !== epochAtStart) return;

        if (!stored) {
          restoreSettled = true;
          commitSnapshot({
            status: 'signed_out',
            student: null,
            error: null,
            canRetryRestore: false,
          });
          return;
        }

        const nowSec = Math.floor(nowMs() / 1000);
        if (stored.expiresAt > nowSec + REFRESH_LEEWAY_SECONDS) {
          currentSession = stored;
          restoreSettled = true;
          commitSnapshot({
            status: 'authenticated',
            student: stored.user,
            error: null,
            canRetryRestore: false,
          });
          return;
        }

        const outcome = await runSingleFlightRefresh(stored.refreshToken, epochAtStart);
        if (sessionEpoch !== epochAtStart) return;

        if (outcome.ok) {
          restoreSettled = true;
          return;
        }

        if (outcome.retryable && isApiError(outcome.error)) {
          // Transient startup refresh errors keep storage & cache intact for 1-tap retry.
          deferRestoreRetry(outcome.error.userMessage);
          return;
        }

        await resetFailedRestore();
      } catch (err) {
        if (sessionEpoch !== epochAtStart) return;
        if (isApiError(err) && err.retryable) {
          deferRestoreRetry(err.userMessage);
          return;
        }
        await resetFailedRestore();
      }
    })();

    pendingRestore = task;
    try {
      await task;
    } finally {
      if (pendingRestore === task) {
        pendingRestore = null;
      }
    }
  }

  async function signIn(email: string, password: string): Promise<void> {
    if (options.authMode.kind === 'misconfigured') {
      commitSnapshot({
        status: 'signed_out',
        student: null,
        error: options.authMode.error,
        canRetryRestore: false,
      });
      return;
    }
    if (options.authMode.kind === 'local_dev') {
      commitSnapshot({
        status: snapshot.status,
        student: snapshot.student,
        error: 'Supabase Auth chưa được cấu hình.',
        canRetryRestore: false,
      });
      return;
    }

    // Advance epoch immediately so an overlapping restore() failure cannot wipe or swallow signIn().
    sessionEpoch += 1;
    const epochAtStart = sessionEpoch;
    let expectedErrorEpoch = epochAtStart;
    commitSnapshot({
      status: snapshot.status,
      student: snapshot.student,
      error: null,
      canRetryRestore: snapshot.canRetryRestore,
    });

    try {
      const nextSession = await options.authMode.authGateway.signInWithPassword(
        email.trim(),
        password
      );
      if (sessionEpoch !== epochAtStart) {
        return;
      }
      sessionEpoch += 1;
      offlineCache.clear();
      const commitEpoch = sessionEpoch;
      expectedErrorEpoch = commitEpoch;
      await persistSessionGuarded(nextSession, commitEpoch);
      if (sessionEpoch !== commitEpoch) {
        return;
      }
      currentSession = nextSession;
      restoreSettled = true;
      commitSnapshot({
        status: 'authenticated',
        student: nextSession.user,
        error: null,
        canRetryRestore: false,
      });
    } catch (err) {
      if (sessionEpoch === expectedErrorEpoch) {
        const msg = isApiError(err)
          ? err.userMessage
          : 'Đăng nhập không thành công. Vui lòng thử lại.';
        commitSnapshot({
          status: snapshot.status,
          student: snapshot.student,
          error: msg,
          canRetryRestore: snapshot.canRetryRestore,
        });
      }
      throw err;
    }
  }

  function finalizeSignedOut(errorMessage: string | null) {
    currentSession = null;
    restoreSettled = true;
    commitSnapshot({
      status: 'signed_out',
      student: null,
      error: errorMessage,
      canRetryRestore: false,
    });
  }

  async function signOut(): Promise<void> {
    sessionEpoch += 1;
    offlineCache.clear();

    if (options.authMode.kind === 'local_dev') {
      currentSession = null;
      restoreSettled = true;
      await clearNativeNotificationCaptureStateBestEffort();
      commitSnapshot({
        status: 'local_dev',
        student: null,
        error: null,
        canRetryRestore: false,
      });
      return;
    }

    if (options.authMode.kind === 'misconfigured') {
      await clearNativeNotificationCaptureStateBestEffort();
      finalizeSignedOut(options.authMode.error);
      return;
    }

    const signOutEpoch = sessionEpoch;
    const previousToken = currentSession?.accessToken;
    try {
      await clearStorageSerialized();
    } catch (err) {
      const clearErr = asStorageClearError(err);
      if (sessionEpoch === signOutEpoch) {
        commitSnapshot({
          status: currentSession ? 'authenticated' : snapshot.status,
          student: currentSession ? currentSession.user : snapshot.student,
          error: clearErr.userMessage,
          canRetryRestore: snapshot.canRetryRestore,
        });
      }
      throw clearErr;
    }

    if (sessionEpoch !== signOutEpoch) {
      return;
    }

    await clearNativeNotificationCaptureStateBestEffort();
    if (sessionEpoch !== signOutEpoch) {
      return;
    }
    finalizeSignedOut(null);

    if (previousToken) {
      await options.authMode.authGateway.signOut(previousToken);
    }
  }

  async function invalidateRevokedSession(authErrorMessage: string | null): Promise<void> {
    sessionEpoch += 1;
    offlineCache.clear();
    const invalidateEpoch = sessionEpoch;
    const previousToken = currentSession?.accessToken;

    // Immediately invalidate the dead session in memory so no request can reuse the revoked token
    // even if keychain deletion fails concurrently.
    currentSession = null;
    restoreSettled = true;

    let storageErrorMessage: string | null = null;
    try {
      await clearStorageSerialized();
    } catch (err) {
      storageErrorMessage = asStorageClearError(err).userMessage;
    }

    if (sessionEpoch !== invalidateEpoch) {
      return;
    }

    await clearNativeNotificationCaptureStateBestEffort();
    if (sessionEpoch !== invalidateEpoch) {
      return;
    }
    finalizeSignedOut(storageErrorMessage ?? authErrorMessage);

    if (previousToken && options.authMode.kind === 'authenticated') {
      try {
        await options.authMode.authGateway.signOut(previousToken);
      } catch {
        // Best-effort gateway sign-out for an already revoked session.
      }
    }
  }

  async function requestJsonWithMeta<T>(
    path: string,
    parse: (raw: unknown) => T,
    config: {
      method?: HttpMethod;
      body?: unknown;
      signal?: AbortSignal;
      authenticated?: boolean;
      timeoutMs?: number;
      allowRetryOn401?: boolean;
      allowEmptyBody?: boolean;
      expectedStatus?: number;
    } = {}
  ): Promise<{ data: T; ledgerRevision?: number }> {
    if (!cleanBaseUrl) {
      throw new ApiError({
        code: 'CONFIG_MISSING',
        message: 'API base URL is not configured.',
        retryable: false,
        userMessage: 'Tính năng này cần máy chủ CARENTA, nhưng app chưa được kết nối với máy chủ.',
      });
    }

    if (config.signal?.aborted) {
      throw createAbortedError();
    }

    const authenticated = config.authenticated ?? true;
    const allowRetry = config.allowRetryOn401 ?? authenticated;
    const startEpoch = sessionEpoch;

    function assertRequestActive() {
      if (config.signal?.aborted || (authenticated && sessionEpoch !== startEpoch)) {
        throw createAbortedError();
      }
    }

    async function sendOnce(tokenOverride?: string): Promise<HttpResponse> {
      const headers: Record<string, string> = {
        Accept: 'application/json',
        'X-Request-ID': nextRequestId(),
      };
      if (config.body !== undefined) {
        headers['Content-Type'] = 'application/json';
      }
      if (authenticated) {
        const token = tokenOverride ?? currentSession?.accessToken;
        if (token) {
          headers.Authorization = `Bearer ${token}`;
        }
      }

      try {
        const res = await transport.send({
          url: `${cleanBaseUrl}${path}`,
          method: config.method ?? 'GET',
          headers,
          body: config.body,
          timeoutMs: config.timeoutMs ?? defaultTimeout,
          signal: config.signal,
        });
        assertRequestActive();
        return res;
      } catch (err) {
        assertRequestActive();
        throw isApiError(err) ? localizeTransportError(err, 'backend') : err;
      }
    }

    const sentToken = authenticated ? currentSession?.accessToken : undefined;
    let response = await sendOnce(sentToken);

    if (
      response.status === 401 &&
      allowRetry &&
      options.authMode.kind === 'authenticated' &&
      currentSession &&
      sessionEpoch === startEpoch
    ) {
      const activeRefreshToken = currentSession.refreshToken;
      let retryToken: string | null = null;

      if (currentSession.accessToken !== sentToken && !pendingRefresh) {
        retryToken = currentSession.accessToken;
      } else {
        const outcome = await runSingleFlightRefresh(activeRefreshToken, startEpoch);
        if (!outcome.ok) {
          if (outcome.retryable) {
            assertRequestActive();
            throw outcome.error;
          }
          if (config.signal?.aborted) {
            throw createAbortedError();
          }
          if (sessionEpoch === startEpoch) {
            await invalidateRevokedSession(
              isApiError(outcome.error) ? outcome.error.userMessage : null
            );
          }
          throw normalizeHttpError(
            response.status,
            response.body.ok ? response.body.data : undefined,
            response.requestId,
            response.ledgerRevision
          );
        }
        assertRequestActive();
        retryToken = outcome.session.accessToken;
      }

      assertRequestActive();

      if (retryToken) {
        response = await sendOnce(retryToken);
      }
    }

    if (!response.ok) {
      throw normalizeHttpError(
        response.status,
        response.body.ok ? response.body.data : undefined,
        response.requestId,
        response.ledgerRevision
      );
    }

    if (config.expectedStatus !== undefined && response.status !== config.expectedStatus) {
      throw new ApiError({
        code: 'UNEXPECTED_RESPONSE',
        message: `Expected HTTP ${config.expectedStatus}, got ${response.status}.`,
        status: response.status,
        requestId: response.requestId,
        ledgerRevision: response.ledgerRevision,
        retryable: false,
        userMessage: 'Phản hồi từ máy chủ không hợp lệ.',
      });
    }

    if (config.allowEmptyBody && (response.status === 204 || !response.body.ok)) {
      return {
        data: parse(response.body.ok ? response.body.data : undefined),
        ledgerRevision: response.ledgerRevision,
      };
    }

    if (!response.body.ok) {
      throw new ApiError({
        code: 'UNEXPECTED_RESPONSE',
        message: 'Invalid JSON response from server.',
        status: response.status,
        requestId: response.requestId,
        retryable: false,
        userMessage: 'Phản hồi từ máy chủ không hợp lệ.',
      });
    }

    return {
      data: parse(response.body.data),
      ledgerRevision: response.ledgerRevision,
    };
  }

  async function requestJson<T>(
    path: string,
    parse: (raw: unknown) => T,
    config: {
      method?: HttpMethod;
      body?: unknown;
      signal?: AbortSignal;
      authenticated?: boolean;
      timeoutMs?: number;
      allowRetryOn401?: boolean;
      allowEmptyBody?: boolean;
      expectedStatus?: number;
    } = {}
  ): Promise<T> {
    const result = await requestJsonWithMeta(path, parse, config);
    return result.data;
  }

  async function readWithFallback<T>(
    cacheKey: string,
    fetcher: () => Promise<{ data: T; ledgerRevision?: number }>,
    readOptions?: FallbackReadOptions
  ): Promise<ReadResult<T>> {
    const allowFallback = readOptions?.allowOfflineFallback ?? true;
    const startScope = getCacheScope();
    const startGeneration = ledgerCacheGeneration;

    try {
      const { data, ledgerRevision } = await fetcher();
      if (
        startScope &&
        getCacheScope() === startScope &&
        ledgerCacheGeneration === startGeneration
      ) {
        offlineCache.set(`${startScope}::${cacheKey}`, {
          data,
          cachedAt: nowMs(),
          ledgerRevision,
        });
      }
      return { data, fromCache: false, ledgerRevision };
    } catch (err) {
      if (
        allowFallback &&
        isOfflineFallbackError(err) &&
        startScope &&
        getCacheScope() === startScope
      ) {
        const cached = offlineCache.get(`${startScope}::${cacheKey}`);
        if (cached) {
          return {
            data: cached.data as T,
            fromCache: true,
            cachedAt: cached.cachedAt,
            ledgerRevision: cached.ledgerRevision,
            error: err,
          };
        }
      }
      throw err;
    }
  }

  const apiClient: CarentaApiClient = {
    checkHealth: (reqOptions) =>
      requestJson('/health', parseHealthResponse, {
        authenticated: false,
        allowRetryOn401: false,
        timeoutMs: HEALTH_TIMEOUT_MS,
        signal: reqOptions?.signal,
      }),
    getAuthMe: (reqOptions) =>
      requestJson('/api/v1/auth/me', parseAuthIdentity, { signal: reqOptions?.signal }),
    extractReceipt: (imageBase64, reqOptions) =>
      requestJson('/api/v1/capture/ocr', parseReceiptOcrDraft, {
        method: 'POST',
        body: { image_base64: imageBase64 },
        timeoutMs: RECEIPT_TIMEOUT_MS,
        signal: reqOptions?.signal,
      }),
    getBudgetSummary: (query, readOptions) => {
      const qs = buildQuery({ today: query?.today, days_remaining: query?.days_remaining });
      return readWithFallback(
        `budget:summary:${qs ? qs.slice(1) : 'default'}`,
        () =>
          requestJsonWithMeta(`/api/v1/budget/summary${qs}`, parseBudgetSummary, {
            signal: readOptions?.signal,
          }),
        readOptions
      );
    },
    getSpendingReport: (query, readOptions) => {
      const params = { period: query?.period, today: query?.today, daily_limit: query?.daily_limit };
      const qs = buildQuery(params);
      const url = `/api/v1/reports${query?.refresh ? buildQuery({ ...params, refresh: 'true' }) : qs}`;
      return readWithFallback(
        // A refreshed report replaces the stored one, so asking again does not make a second copy.
        `reports:${qs ? qs.slice(1) : 'default'}`,
        () =>
          requestJsonWithMeta(url, parseSpendingReport, {
            timeoutMs: REPORT_TIMEOUT_MS,
            signal: readOptions?.signal,
          }),
        readOptions
      );
    },
    judgeSpending: (payload, reqOptions) =>
      requestJson('/api/v1/spending-coach', parseSpendingCoach, {
        method: 'POST',
        body: payload,
        timeoutMs: REPORT_TIMEOUT_MS,
        signal: reqOptions?.signal,
      }),
    configureBudget: async (payload, reqOptions) => {
      const res = await requestJson('/api/v1/budget/config', parseBudgetConfigResponse, {
        method: 'POST',
        body: payload,
        signal: reqOptions?.signal,
      });
      invalidateLedgerCache();
      return res;
    },
    listTransactions: (query, readOptions) => {
      const qs = buildQuery({
        start_date: query?.start_date,
        end_date: query?.end_date,
        kind: query?.kind,
      });
      return readWithFallback(
        `transactions:list:${qs ? qs.slice(1) : 'default'}`,
        () =>
          requestJsonWithMeta(`/api/v1/transactions${qs}`, parseTransactionList, {
            signal: readOptions?.signal,
          }),
        readOptions
      );
    },
    createTransaction: async (payload, reqOptions) => {
      const res = await requestJson('/api/v1/transactions', parseTransaction, {
        method: 'POST',
        body: payload,
        signal: reqOptions?.signal,
      });
      invalidateLedgerCache();
      return res;
    },
    getTransaction: (id, reqOptions) =>
      requestJson(`/api/v1/transactions/${encodeURIComponent(id)}`, parseTransaction, {
        signal: reqOptions?.signal,
      }),
    deleteTransaction: async (id, reqOptions) => {
      try {
        await requestJson(`/api/v1/transactions/${encodeURIComponent(id)}`, () => undefined, {
          method: 'DELETE',
          allowEmptyBody: true,
          expectedStatus: 204,
          signal: reqOptions?.signal,
        });
      } catch (err) {
        if (isApiError(err) && (err.status === 404 || err.code === 'NOT_FOUND')) {
          invalidateLedgerCache();
        }
        throw err;
      }
      invalidateLedgerCache();
    },
    getHabitSuggestion: (reqOptions) =>
      requestJson('/api/v1/habits/suggestion', parseHabitSuggestion, {
        signal: reqOptions?.signal,
      }),
    confirmHabit: async (id, reqOptions) => {
      const res = await requestJson(`/api/v1/habits/${encodeURIComponent(id)}/confirm`, parseTransaction, {
        method: 'POST',
        signal: reqOptions?.signal,
      });
      invalidateLedgerCache();
      return res;
    },
    dismissHabit: (id, reqOptions) =>
      requestJson(`/api/v1/habits/${encodeURIComponent(id)}/dismiss`, parseHabitSuggestion, {
        method: 'POST',
        signal: reqOptions?.signal,
      }),
    listGoals: (today, reqOptions) =>
      requestJson(`/api/v1/goals${buildQuery({ today })}`, parseGoalList, {
        signal: reqOptions?.signal,
      }),
    createGoal: async (payload, today, reqOptions) => {
      const res = await requestJson(`/api/v1/goals${buildQuery({ today })}`, parseGoal, {
        method: 'POST',
        body: payload,
        signal: reqOptions?.signal,
      });
      invalidateLedgerCache();
      return res;
    },
    getActiveGoal: (today, readOptions) => {
      const qs = buildQuery({ today });
      return readWithFallback(
        `goal:active:${today || 'default'}`,
        () =>
          requestJsonWithMeta(`/api/v1/goal${qs}`, parseGoal, {
            signal: readOptions?.signal,
          }),
        readOptions
      );
    },
    setActiveGoal: async (payload, today, reqOptions) => {
      const res = await requestJson(`/api/v1/goal${buildQuery({ today })}`, parseGoal, {
        method: 'POST',
        body: payload,
        signal: reqOptions?.signal,
      });
      invalidateLedgerCache();
      return res;
    },
    updateActiveGoal: async (payload, today, reqOptions) => {
      const res = await requestJson(`/api/v1/goal${buildQuery({ today })}`, parseGoal, {
        method: 'PATCH',
        body: payload,
        signal: reqOptions?.signal,
      });
      invalidateLedgerCache();
      return res;
    },
    allocateToActiveGoal: async (payload, today, reqOptions) => {
      const res = await requestJson(`/api/v1/goal/allocate${buildQuery({ today })}`, parseGoal, {
        method: 'POST',
        body: payload,
        signal: reqOptions?.signal,
      });
      invalidateLedgerCache();
      return res;
    },
    withdrawFromGoal: async (payload, today, reqOptions) => {
      const res = await requestJson(`/api/v1/goal/withdraw${buildQuery({ today })}`, parseGoal, {
        method: 'POST',
        body: payload,
        signal: reqOptions?.signal,
      });
      invalidateLedgerCache();
      return res;
    },
    listSavingsMovements: (reqOptions) =>
      requestJson('/api/v1/goal/movements', parseSavingsMovements, { signal: reqOptions?.signal }),
    getAssistantSnapshot: (readOptions) =>
      readWithFallback(
        'assistant:snapshot',
        () =>
          requestJsonWithMeta('/api/v1/assistant/snapshot', parseAssistantSnapshotResponse, {
            signal: readOptions?.signal,
          }),
        readOptions
      ),
    sendChatMessage: (payload, reqOptions) =>
      requestJson('/api/v1/assistant/chat', parseChatTurn, {
        method: 'POST',
        body: payload,
        timeoutMs: CHAT_TIMEOUT_MS,
        signal: reqOptions?.signal,
      }),
    resolveChatConsent: (payload, reqOptions) =>
      requestJson('/api/v1/assistant/chat/consent', parseChatTurn, {
        method: 'POST',
        body: payload,
        timeoutMs: CHAT_TIMEOUT_MS,
        signal: reqOptions?.signal,
      }),
    closeChat: (conversationId, reqOptions) =>
      requestJson(`/api/v1/assistant/chat/${encodeURIComponent(conversationId)}`, () => undefined, {
        method: 'DELETE',
        allowEmptyBody: true,
        expectedStatus: 204,
        signal: reqOptions?.signal,
      }),
    listProactiveTriggers: (readOptions) =>
      readWithFallback(
        'assistant:triggers',
        () =>
          requestJsonWithMeta('/api/v1/assistant/triggers', parseProactiveTriggerListResponse, {
            signal: readOptions?.signal,
          }),
        readOptions
      ),
    dismissProactiveTrigger: (triggerId, reqOptions) =>
      requestJson(
        `/api/v1/assistant/triggers/${encodeURIComponent(triggerId)}/dismiss`,
        parseTriggerDismissResponse,
        {
          method: 'POST',
          signal: reqOptions?.signal,
        }
      ),
    runAssistantJob: (jobName, reqOptions) =>
      requestJson(
        `/api/v1/jobs/${encodeURIComponent(jobName)}/run`,
        parseScheduledJobRunResponse,
        {
          method: 'POST',
          signal: reqOptions?.signal,
        }
      ),
    getJobStatus: (reqOptions) =>
      requestJson('/api/v1/jobs/status', parseJobStatusResponse, {
        signal: reqOptions?.signal,
      }),
    checkReadiness: (reqOptions) =>
      requestJson('/ready', parseReadinessResponse, {
        authenticated: false,
        allowRetryOn401: false,
        timeoutMs: HEALTH_TIMEOUT_MS,
        signal: reqOptions?.signal,
      }),
    parseVoiceCapture: (payload, reqOptions) =>
      requestJson('/api/v1/capture/voice', parseVoiceCaptureDraft, {
        method: 'POST',
        body: payload,
        timeoutMs: VOICE_CAPTURE_TIMEOUT_MS,
        signal: reqOptions?.signal,
      }),
    recommendTransport: (payload, reqOptions) =>
      requestJson('/api/v1/transport/recommend', parseTransportRecommendResponse, {
        method: 'POST',
        body: payload,
        signal: reqOptions?.signal,
      }),
    autocompleteTransportPlaces: (query, reqOptions) =>
      requestJson(
        `/api/v1/transport/autocomplete${buildQuery({ q: query })}`,
        parseTransportAutocompleteResponse,
        {
          signal: reqOptions?.signal,
        }
      ),
    getTransportPlaceDetail: (refId, reqOptions) =>
      requestJson(
        `/api/v1/transport/place${buildQuery({ ref_id: refId })}`,
        parseTransportPlaceDetail,
        {
          signal: reqOptions?.signal,
        }
      ),
    getForwardingAlias: (reqOptions) =>
      requestJson('/api/v1/ingest/forwarding-alias', parseForwardingAliasResponse, {
        signal: reqOptions?.signal,
      }),
    regenerateForwardingAlias: (reqOptions) =>
      requestJson('/api/v1/ingest/forwarding-alias/regenerate', parseForwardingAliasResponse, {
        method: 'POST',
        signal: reqOptions?.signal,
      }),
    clearForwardingVerification: (reqOptions) =>
      requestJson('/api/v1/ingest/forwarding-alias/verification', parseClearVerificationResponse, {
        method: 'DELETE',
        signal: reqOptions?.signal,
      }),
    listPendingCaptures: (reqOptions) =>
      requestJson('/api/v1/ingest/pending-captures', parsePendingCaptureListResponse, {
        signal: reqOptions?.signal,
      }),
    reviewPendingCapture: (captureId, payload, reqOptions) =>
      requestJson(
        `/api/v1/ingest/pending-captures/${encodeURIComponent(captureId)}/review`,
        parsePendingCaptureReviewResponse,
        {
          method: 'POST',
          body: payload,
          signal: reqOptions?.signal,
        }
      ),
    triggerSampleTestOrder: (reqOptions) =>
      requestJson('/api/v1/ingest/test-order', parsePendingCaptureResponse, {
        method: 'POST',
        signal: reqOptions?.signal,
      }),
    getItemizedStats: (query, reqOptions) =>
      requestJson(
        `/api/v1/ingest/itemized-stats${buildQuery({
          period: query?.period,
          today: query?.today,
          start_date: query?.start_date,
          end_date: query?.end_date,
        })}`,
        parseItemizedStatsResponse,
        {
          signal: reqOptions?.signal,
        }
      ),
  };

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    restore,
    signIn,
    signOut,
    apiClient,
  };
}

export function createDefaultCarentaRuntime(env?: RawMobileEnv): CarentaRuntime {
  const resolved = resolveMobileConfig(env);
  const httpTransport = createFetchTransport();

  let authMode: RuntimeAuthMode;
  if (resolved.authMode.kind === 'supabase') {
    authMode = {
      kind: 'authenticated',
      storage: createSecureSessionStorage(),
      authGateway: createSupabaseAuthGateway({
        supabaseUrl: resolved.authMode.supabaseUrl,
        supabaseAnonKey: resolved.authMode.supabaseAnonKey,
        httpTransport,
      }),
    };
  } else if (resolved.authMode.kind === 'misconfigured') {
    authMode = { kind: 'misconfigured', error: resolved.authMode.error };
  } else {
    authMode = { kind: 'local_dev' };
  }

  return createCarentaRuntime({
    apiBaseUrl: resolved.apiBaseUrl,
    authMode,
    httpTransport,
  });
}
