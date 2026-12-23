import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type {
  TransactionCreate,
  TransactionResponse,
  VoiceCaptureDraft,
  VoiceCaptureDraftItem,
  VoiceCaptureRequest,
  VoiceDraftLike,
} from '../../api/contracts';
import { isApiError, isOfflineFallbackError } from '../../api/errors';
import { useOptionalAuth } from '../../auth/AuthContext';
import { type ManualEntryPrefill, useOptionalLedger } from '../../context/LedgerContext';
import {
  useOptionalVoiceCapture,
  type VoiceCaptureFlowState,
} from '../../context/VoiceCaptureContext';
import type { RequestOptions } from '../../runtime/carentaRuntime';
import { todayInVietnam } from '../../savings/goal';
import { radius, shadows, spacing, typography } from '../../theme';
import { useComponentColors, useThemedStyles } from '../../context/ThemeContext';
import type { AppAction } from '../../planner/commands';
import { interpretCommand } from '../../planner/commands';
import { ALL_WEEKDAYS } from '../../planner/types';
import { useAppActions } from '../../planner/useAppActions';
import { CATEGORIES, todayIsoDate, type CategoryId, type TransactionKind } from '../../types/transaction';
import {
  clampRecordingDurationMs,
  useExpoVoiceRecorderAdapter,
  type VoicePermissionResult,
  type VoiceRecorderAdapter,
  type VoiceRecordingResult,
} from '../../voice/voiceRecorderAdapter';
import {
  clearPendingVoiceBatch,
  getPendingVoiceBatch,
  resolveVoiceAccountKey,
  savePendingVoiceBatch,
} from '../../voice/pendingVoiceBatchStore';
import { Button } from '../Button';
import { ActionCard } from '../planner/ActionCard';
import { hasValidConfirmableDraft, VoiceDraftReviewSheet } from './VoiceDraftReviewSheet';
import { VoiceRecordingBar } from './VoiceRecordingBar';

export type VoiceCaptureStage = VoiceCaptureFlowState;

export type ParseVoiceCaptureFn = (
  payload: VoiceCaptureRequest,
  options?: RequestOptions
) => Promise<VoiceCaptureDraft>;

export interface VoiceCaptureModalProps {
  visible?: boolean;
  onClose?: () => void;
  adapter?: VoiceRecorderAdapter;
  parseVoiceCapture?: ParseVoiceCaptureFn;
  onRecordingComplete?: (result: VoiceRecordingResult) => void;
  onDraftReady?: (draft: VoiceDraftLike) => void;
  onOpenManualEntry?: (prefill?: ManualEntryPrefill) => void;
}

interface VoiceCaptureModalBodyProps {
  adapter: VoiceRecorderAdapter;
  savingDraftRef: React.RefObject<boolean>;
  parseVoiceCapture?: ParseVoiceCaptureFn;
  onClose: () => void;
  onRecordingComplete?: (result: VoiceRecordingResult) => void;
  onDraftReady?: (draft: VoiceDraftLike) => void;
  onOpenManualEntry?: (prefill?: ManualEntryPrefill) => void;
}

type ErrorSubstate = 'permission_denied' | 'permission_blocked' | 'api_or_recorder';

type PermissionOutcome =
  | { kind: 'granted' }
  | { kind: 'denied'; canAskAgain: boolean }
  | { kind: 'error'; message: string };

/** Requests that are not one entry of today, so they get their own card instead of a draft. */
const SPOKEN_ACTIONS: ReadonlySet<AppAction['type']> = new Set([
  'add_plan', 'add_habit', 'save_money', 'withdraw_savings', 'set_day_limit', 'set_daily_limit',
]);
const SPOKEN_TITLES: Partial<Record<AppAction['type'], readonly [title: string, done: string]>> = {
  add_plan: ['Đặt lịch thu chi', 'Đã đặt lịch thu chi'],
  add_habit: ['Lưu thói quen', 'Đã lưu thói quen'],
  save_money: ['Thêm tiền tiết kiệm', 'Đã cất vào heo'],
  withdraw_savings: ['Rút tiền tiết kiệm', 'Đã rút tiền tiết kiệm'],
};
const spokenTitle = (action: AppAction) => SPOKEN_TITLES[action.type] ?? ['Đổi hạn mức', 'Đã đổi hạn mức'];

const REVEAL_STEP_MS = 40;
const REVEAL_HOLD_MS = 80;

function buildRevealSteps(recognizedText: string | null): string[] {
  const clean = recognizedText?.trim() ?? '';
  if (!clean) {
    return [];
  }
  const words = clean.split(/\s+/);
  if (words.length >= 2) {
    return words.map((_, index) => words.slice(0, index + 1).join(' '));
  }
  if (clean.length >= 4) {
    return [clean.slice(0, Math.ceil(clean.length / 2)), clean];
  }
  return [clean];
}

function resolveVoiceError(error: unknown): { message: string; isOffline: boolean } {
  if (isOfflineFallbackError(error)) {
    return {
      message: `${error.userMessage} Bản ghi chưa được lưu; hãy thử lại khi có mạng hoặc nhập thủ công.`,
      isOffline: true,
    };
  }
  if (isApiError(error)) {
    return {
      message: error.userMessage,
      isOffline: false,
    };
  }
  if (error instanceof Error && error.message) {
    return {
      message: error.message,
      isOffline: false,
    };
  }
  return {
    message: 'Không thể xử lý giọng nói lúc này. Vui lòng thử lại hoặc nhập thủ công.',
    isOffline: false,
  };
}

function extractExplicitTimeFromDraft(draft: Pick<VoiceDraftLike, 'timestamp'>): string | undefined {
  if (draft.timestamp) {
    const match = /T(\d{2}:\d{2})/.exec(draft.timestamp);
    if (match?.[1]) {
      return match[1];
    }
  }
  return undefined;
}

function buildAttemptDisplayItem(
  draft: VoiceDraftLike | null,
  origIdx: number,
  attempt: { payload: TransactionCreate; spokenTime?: string }
): VoiceCaptureDraftItem {
  const baseItem = draft?.items?.[origIdx];
  const payloadCat = Object.hasOwn(CATEGORIES, attempt.payload.category)
    ? (attempt.payload.category as CategoryId)
    : (baseItem?.category ?? 'other');
  const remainingUncertain = (baseItem?.uncertain_fields ?? []).filter(
    (f) => f !== 'amount' && f !== 'category'
  );
  return {
    kind: attempt.payload.kind,
    amount: attempt.payload.amount,
    currency: 'VND',
    category: payloadCat,
    merchant: baseItem?.merchant ?? null,
    description: attempt.payload.note ?? baseItem?.description ?? null,
    occurred_on: attempt.payload.date,
    timestamp: baseItem?.timestamp ?? null,
    uncertain_fields: remainingUncertain,
    has_low_confidence: remainingUncertain.length > 0,
  };
}

function buildPendingDisplayItems(
  draft: VoiceDraftLike | null,
  pendingAttempts:
    | Map<number, { payload: TransactionCreate; spokenTime?: string }>
    | readonly (readonly [number, { payload: TransactionCreate; spokenTime?: string }])[]
): Record<number, VoiceCaptureDraftItem> {
  const result: Record<number, VoiceCaptureDraftItem> = {};
  const entries =
    pendingAttempts instanceof Map ? pendingAttempts.entries() : pendingAttempts;
  for (const [pendingIdx, attempt] of entries) {
    result[pendingIdx] = buildAttemptDisplayItem(draft, pendingIdx, attempt);
  }
  return result;
}

class PlanError extends Error {}

class BatchItemError {
  constructor(
    readonly origIdx: number,
    readonly amount: number,
    readonly error: unknown
  ) {}
}

function isDefinitiveRejection(error: unknown, isReplay = false): boolean {
  if (!isApiError(error)) return false;
  if (!isReplay && (error.status === 401 || error.status === 403)) {
    return true;
  }
  if (
    error.status === 400 ||
    error.status === 404 ||
    error.status === 422
  ) {
    return true;
  }
  return (
    error.code === 'LARGE_AMOUNT_CONFIRMATION_REQUIRED' ||
    error.code === 'VALIDATION_ERROR' ||
    error.code === 'TRANSACTION_DATE_IN_FUTURE' ||
    error.code === 'LEDGER_LIMIT_EXCEEDED' ||
    error.code === 'BAD_REQUEST'
  );
}

function extractTimeFromDraft(draft: VoiceDraftLike): string {
  return (
    extractExplicitTimeFromDraft(draft) ??
    (() => {
      const now = new Date();
      return `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`;
    })()
  );
}

async function ensureMicPermission(
  adapter: VoiceRecorderAdapter,
  isRetry: boolean
): Promise<PermissionOutcome> {
  try {
    const current = await adapter.getPermission();
    if (current.granted) {
      return { kind: 'granted' };
    }
    if (!current.canAskAgain && !isRetry) {
      return { kind: 'denied', canAskAgain: false };
    }
    const requested: VoicePermissionResult = await adapter.requestPermission();
    if (requested.granted) {
      return { kind: 'granted' };
    }
    return { kind: 'denied', canAskAgain: requested.canAskAgain };
  } catch {
    return { kind: 'error', message: 'Không thể kiểm tra quyền truy cập micro.' };
  }
}

function draftToTransactionInput(
  draft: VoiceDraftLike,
  fallbackDate: string
): {
  kind: TransactionKind;
  amount: number;
  categoryId: CategoryId;
  note: string;
  date: string;
  time: string;
} {
  const kind = draft.kind ?? 'expense';
  const categoryId = kind === 'income' ? 'other' : (draft.category ?? 'other');
  const categoryInfo = CATEGORIES[categoryId] ?? CATEGORIES.other;
  const resolvedNote =
    draft.description?.trim() ||
    draft.merchant?.trim() ||
    draft.recognized_text?.trim() ||
    (kind === 'income' ? 'Khoản thu' : categoryInfo.name);

  return {
    kind,
    amount: draft.amount as number,
    categoryId,
    note: resolvedNote,
    date: draft.occurred_on ?? fallbackDate,
    time: extractTimeFromDraft(draft),
  };
}

function VoiceCaptureModalBody({
  adapter,
  savingDraftRef,
  parseVoiceCapture,
  onClose,
  onRecordingComplete,
  onDraftReady,
  onOpenManualEntry,
}: VoiceCaptureModalBodyProps) {
  const colors = useComponentColors();
  const styles = useThemedStyles(makeStyles);
  const auth = useOptionalAuth();
  const ledger = useOptionalLedger();
  const voiceContext = useOptionalVoiceCapture();
  const appActions = useAppActions();
  const planner = appActions?.planner;
  const addPlan = planner?.addPlan;
  const planEntry = useMemo(
    () =>
      addPlan
        ? (entry: ReturnType<typeof draftToTransactionInput>) =>
            addPlan(
              {
                title: entry.note, kind: entry.kind, categoryId: entry.categoryId, amountVnd: entry.amount,
                startDate: entry.date, endDate: entry.date, weekdays: ALL_WEEKDAYS,
              },
              'voice'
            )
        : null,
    [addPlan]
  );
  /** A spoken schedule or habit ("3 tuần tới mỗi ngày 6k xe bus") to confirm instead of one entry. */
  const [spokenAction, setSpokenAction] = useState<{ readonly id: string; readonly action: AppAction } | null>(null);
  const interpretRef = useRef<(text: string | null) => AppAction | null>(() => null);
  const planToday = planner?.today;
  const planHabits = planner?.habits;
  useEffect(() => {
    interpretRef.current = (text) => {
      if (!text || !planToday || !planHabits) return null;
      const result = interpretCommand(text, { today: planToday, habits: planHabits });
      return result?.type === 'action' && SPOKEN_ACTIONS.has(result.action.type) ? result.action : null;
    };
  }, [planHabits, planToday]);
  const isCommand = Boolean(voiceContext?.onTranscript);
  // Typing an entry by hand is no answer to a request for the assistant.
  const manualEntryHandler = isCommand ? undefined : (onOpenManualEntry ?? ledger?.openManualEntry);
  const effectiveParseVoiceCapture = parseVoiceCapture ?? auth?.apiClient.parseVoiceCapture;

  const [fallbackState, setFallbackState] = useState<{
    flowState: VoiceCaptureFlowState;
    draft: VoiceDraftLike | null;
    errorMessage: string | null;
  }>({
    flowState: 'requesting_permission',
    draft: null,
    errorMessage: null,
  });

  const flowState = voiceContext ? voiceContext.flowState : fallbackState.flowState;
  const activeDraft = voiceContext ? voiceContext.draft : fallbackState.draft;
  const activeErrorMessage = voiceContext ? voiceContext.errorMessage : fallbackState.errorMessage;

  const voiceContextRef = useRef(voiceContext);
  useEffect(() => {
    voiceContextRef.current = voiceContext;
  }, [voiceContext]);

  const setFlowState = useCallback((next: VoiceCaptureFlowState) => {
    if (voiceContextRef.current) {
      voiceContextRef.current.setFlowState(next);
    } else {
      setFallbackState((prev) => ({ ...prev, flowState: next }));
    }
  }, []);

  const setActiveDraft = useCallback((next: VoiceDraftLike | null) => {
    if (voiceContextRef.current) {
      voiceContextRef.current.setDraft(next);
    } else {
      setFallbackState((prev) => ({ ...prev, draft: next }));
    }
  }, []);

  const setActiveError = useCallback((message: string | null) => {
    if (voiceContextRef.current) {
      voiceContextRef.current.setErrorMessage(message);
    } else {
      setFallbackState((prev) => ({ ...prev, errorMessage: message }));
    }
  }, []);

  const [errorSubstate, setErrorSubstate] = useState<ErrorSubstate>('api_or_recorder');
  const [isOfflineError, setIsOfflineError] = useState<boolean>(false);
  const [isCapturedFallback, setIsCapturedFallback] = useState<boolean>(false);
  const [revealedText, setRevealedText] = useState<string>('');
  const [capturedRecording, setCapturedRecording] = useState<VoiceRecordingResult | null>(null);
  const [isSavingDraft, setIsSavingDraft] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pendingLargeSingleAmount, setPendingLargeSingleAmount] = useState<number | null>(null);
  const [pendingLargeItem, setPendingLargeItem] = useState<{
    origIdx: number;
    amount: number;
  } | null>(null);
  const [draftVersion, setDraftVersion] = useState(0);
  const [isSingleDraftDeleted, setIsSingleDraftDeleted] = useState(false);
  const [pendingSingleDate, setPendingSingleDate] = useState<string | null>(null);
  const [savedMultiIndices, setSavedMultiIndices] = useState<number[]>([]);
  const [deletedMultiIndices, setDeletedMultiIndices] = useState<number[]>([]);
  const [lockedMultiIndices, setLockedMultiIndices] = useState<number[]>([]);
  const [pendingLockedItems, setPendingLockedItems] = useState<
    Record<number, VoiceCaptureDraftItem>
  >({});
  const [savedMultiItems, setSavedMultiItems] = useState<
    Record<number, VoiceCaptureDraftItem>
  >({});
  const [initialExcludedMultiIndices, setInitialExcludedMultiIndices] = useState<number[]>([]);
  const [initialEditedMultiItems, setInitialEditedMultiItems] = useState<
    Record<number, VoiceCaptureDraftItem>
  >({});
  const draftSaveKey = useRef<string | null>(null);
  const pendingSingleAttemptRef = useRef<{
    payload: TransactionCreate;
    spokenTime?: string;
  } | null>(null);
  const savedMultiIndicesRef = useRef<Set<number>>(new Set());
  const savedMultiItemsRef = useRef<Record<number, VoiceCaptureDraftItem>>({});
  const deletedMultiIndicesRef = useRef<Set<number>>(new Set());
  const excludedMultiIndicesRef = useRef<number[]>([]);
  const editedMultiItemsRef = useRef<Record<number, VoiceCaptureDraftItem>>({});
  const pendingMultiAttemptsRef = useRef<
    Map<number, { payload: TransactionCreate; spokenTime?: string }>
  >(new Map());
  const accountKey = resolveVoiceAccountKey(auth);
  const activeDraftRef = useRef<VoiceDraftLike | null>(activeDraft);
  useEffect(() => {
    activeDraftRef.current = activeDraft;
  }, [activeDraft]);

  const adapterRef = useRef(adapter);
  const parseRef = useRef(effectiveParseVoiceCapture);
  const onDraftReadyRef = useRef(onDraftReady);
  const capturedRef = useRef<VoiceRecordingResult | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const revealTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recordingStartedAtMsRef = useRef<number | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    adapterRef.current = adapter;
  }, [adapter]);

  useEffect(() => {
    parseRef.current = effectiveParseVoiceCapture;
  }, [effectiveParseVoiceCapture]);

  useEffect(() => {
    onDraftReadyRef.current = onDraftReady;
  }, [onDraftReady]);

  useEffect(() => {
    capturedRef.current = capturedRecording;
  }, [capturedRecording]);

  useEffect(() => {
    if (flowState === 'recording') {
      if (recordingStartedAtMsRef.current === null) {
        recordingStartedAtMsRef.current = Date.now();
      }
    } else {
      recordingStartedAtMsRef.current = null;
    }
  }, [flowState]);

  const clearRevealTimer = useCallback(() => {
    if (revealTimeoutRef.current !== null) {
      clearTimeout(revealTimeoutRef.current);
      revealTimeoutRef.current = null;
    }
  }, []);

  const abortInFlightUpload = useCallback(() => {
    if (uploadAbortRef.current) {
      uploadAbortRef.current.abort();
      uploadAbortRef.current = null;
    }
  }, []);

  const cleanupCapturedTempFile = useCallback(() => {
    if (capturedRef.current) {
      adapterRef.current.deleteTempFile(capturedRef.current.uri);
      capturedRef.current = null;
      setCapturedRecording(null);
    }
  }, []);

  const handleClose = useCallback(() => {
    if (savingDraftRef.current) return;
    abortInFlightUpload();
    clearRevealTimer();
    cleanupCapturedTempFile();
    setIsCapturedFallback(false);
    setIsSingleDraftDeleted(false);
    pendingSingleAttemptRef.current = null;
    setPendingSingleDate(null);
    setRevealedText('');
    setSpokenAction(null);
    setActiveDraft(null);
    setActiveError(null);
    setFlowState('idle');
    onClose();
  }, [
    abortInFlightUpload,
    cleanupCapturedTempFile,
    clearRevealTimer,
    onClose,
    savingDraftRef,
    setActiveDraft,
    setActiveError,
    setFlowState,
  ]);

  const applyPermissionOutcome = useCallback(
    (outcome: PermissionOutcome) => {
      if (outcome.kind === 'granted') {
        setErrorSubstate('api_or_recorder');
        setFlowState('recording');
      } else if (outcome.kind === 'denied') {
        setErrorSubstate(outcome.canAskAgain ? 'permission_denied' : 'permission_blocked');
        setFlowState('error');
      } else {
        setErrorSubstate('api_or_recorder');
        setActiveError(outcome.message);
        setFlowState('error');
      }
    },
    [setActiveError, setFlowState]
  );

  useEffect(() => {
    isMountedRef.current = true;
    const recoveredBatch = getPendingVoiceBatch(accountKey);
    if (recoveredBatch && recoveredBatch.pendingAttempts.length > 0) {
      void Promise.resolve().then(() => {
        if (!isMountedRef.current) return;
        draftSaveKey.current = recoveredBatch.draftSaveKey;
        savedMultiIndicesRef.current = new Set(recoveredBatch.savedIndices);
        const restoredSavedItems: Record<number, VoiceCaptureDraftItem> = {};
        for (const savedIdx of recoveredBatch.savedIndices) {
          const savedItem = recoveredBatch.editedItems[savedIdx];
          if (savedItem) {
            restoredSavedItems[savedIdx] = savedItem;
          }
        }
        savedMultiItemsRef.current = restoredSavedItems;
        deletedMultiIndicesRef.current = new Set(recoveredBatch.deletedIndices);
        excludedMultiIndicesRef.current = [...recoveredBatch.excludedIndices];
        editedMultiItemsRef.current = { ...recoveredBatch.editedItems };
        pendingMultiAttemptsRef.current = new Map(recoveredBatch.pendingAttempts);
        setSavedMultiIndices(recoveredBatch.savedIndices);
        setSavedMultiItems(restoredSavedItems);
        setDeletedMultiIndices(recoveredBatch.deletedIndices);
        setLockedMultiIndices(recoveredBatch.pendingAttempts.map(([idx]) => idx));
        setPendingLockedItems(
          buildPendingDisplayItems(recoveredBatch.draft, recoveredBatch.pendingAttempts)
        );
        setInitialExcludedMultiIndices(recoveredBatch.excludedIndices);
        setInitialEditedMultiItems(recoveredBatch.editedItems);
        setPendingLargeItem(recoveredBatch.pendingLargeItem);
        setIsSingleDraftDeleted(false);
        setSaveError('Phát hiện giao dịch chưa đồng bộ từ phiên trước. Nhấn Xác nhận để đồng bộ lại.');
        setDraftVersion((v) => v + 1);
        setActiveDraft(recoveredBatch.draft);
        setFlowState('review');
      });
    } else {
      void ensureMicPermission(adapterRef.current, false).then((outcome) => {
        if (isMountedRef.current) {
          applyPermissionOutcome(outcome);
        }
      });
    }

    return () => {
      isMountedRef.current = false;
      abortInFlightUpload();
      clearRevealTimer();
      if (capturedRef.current) {
        adapterRef.current.deleteTempFile(capturedRef.current.uri);
        capturedRef.current = null;
      }
    };
  }, [abortInFlightUpload, accountKey, applyPermissionOutcome, clearRevealTimer, setActiveDraft, setFlowState]);

  const startProgressiveReveal = useCallback(
    (parsedDraft: VoiceCaptureDraft) => {
      clearRevealTimer();
      draftSaveKey.current = null;
      pendingSingleAttemptRef.current = null;
      savedMultiIndicesRef.current.clear();
      savedMultiItemsRef.current = {};
      deletedMultiIndicesRef.current.clear();
      excludedMultiIndicesRef.current = [];
      editedMultiItemsRef.current = {};
      pendingMultiAttemptsRef.current.clear();
      clearPendingVoiceBatch(accountKey);
      setSavedMultiIndices([]);
      setSavedMultiItems({});
      setDeletedMultiIndices([]);
      setLockedMultiIndices([]);
      setPendingLockedItems({});
      setInitialExcludedMultiIndices([]);
      setInitialEditedMultiItems({});
      setSaveError(null);
      setPendingLargeSingleAmount(null);
      setIsSingleDraftDeleted(false);
      setPendingSingleDate(null);
      setPendingLargeItem(null);
      setDraftVersion((v) => v + 1);
      const steps = buildRevealSteps(parsedDraft.recognized_text);
      setFlowState('revealing');

      const finishReveal = () => {
        if (!isMountedRef.current) return;
        const onTranscript = voiceContextRef.current?.onTranscript;
        if (onTranscript) {
          const text = parsedDraft.recognized_text?.trim();
          if (text) {
            handleClose();
            onTranscript(text);
            return;
          }
          setErrorSubstate('api_or_recorder');
          setActiveError('Mình chưa nghe rõ. Bạn nói lại gần micro hơn nhé.');
          setFlowState('error');
          return;
        }
        const externalDraftHandler = onDraftReadyRef.current;
        if (externalDraftHandler) {
          handleClose();
          externalDraftHandler(parsedDraft);
          return;
        }
        const action =
          (parsedDraft.items?.length ?? 0) > 1 ? null : interpretRef.current(parsedDraft.recognized_text);
        setSpokenAction(
          action ? { id: `voice-${Date.now()}-${Math.random().toString(36).slice(2)}`, action } : null
        );
        setActiveDraft(parsedDraft);
        setFlowState('review');
      };

      if (steps.length === 0) {
        setRevealedText('');
        revealTimeoutRef.current = setTimeout(finishReveal, REVEAL_HOLD_MS);
        return;
      }

      setRevealedText(steps[0]);
      let stepIndex = 1;

      const scheduleNext = () => {
        if (!isMountedRef.current) return;
        if (stepIndex < steps.length) {
          const nextValue = steps[stepIndex];
          stepIndex += 1;
          revealTimeoutRef.current = setTimeout(() => {
            if (!isMountedRef.current) return;
            setRevealedText(nextValue);
            scheduleNext();
          }, REVEAL_STEP_MS);
        } else {
          revealTimeoutRef.current = setTimeout(finishReveal, REVEAL_HOLD_MS);
        }
      };

      scheduleNext();
    },
    [clearRevealTimer, handleClose, accountKey, setActiveDraft, setActiveError, setFlowState]
  );

  const handleManualFallback = useCallback((prefill?: ManualEntryPrefill) => {
    handleClose();
    manualEntryHandler?.(prefill);
  }, [handleClose, manualEntryHandler]);

  const handleRecordingComplete = useCallback(
    async (result: VoiceRecordingResult) => {
      const elapsedMs =
        recordingStartedAtMsRef.current !== null
          ? Math.max(1, Date.now() - recordingStartedAtMsRef.current)
          : 1;
      recordingStartedAtMsRef.current = null;

      onRecordingComplete?.(result);

      const parseFn = parseRef.current;
      if (!parseFn && onRecordingComplete) {
        setCapturedRecording(result);
        capturedRef.current = result;
        setIsCapturedFallback(true);
        return;
      }

      abortInFlightUpload();
      clearRevealTimer();
      const abortController = new AbortController();
      uploadAbortRef.current = abortController;

      setIsOfflineError(false);
      setActiveError(null);
      setErrorSubstate('api_or_recorder');
      setFlowState('uploading');

      try {
        const audioBase64 = await adapterRef.current.readAudioBase64(result.uri);
        if (abortController.signal.aborted || !isMountedRef.current) {
          return;
        }

        if (!parseFn) {
          throw new Error('Dịch vụ phân tích giọng nói hiện chưa khả dụng.');
        }

        setFlowState('processing');
        const parsedDraft = await parseFn(
          {
            audio_base64: audioBase64,
            mime_type: result.mimeType || 'audio/m4a',
            duration_ms: clampRecordingDurationMs(result.durationMillis, elapsedMs),
          },
          { signal: abortController.signal }
        );

        if (abortController.signal.aborted || !isMountedRef.current) {
          return;
        }

        startProgressiveReveal(parsedDraft);
      } catch (err) {
        if (
          abortController.signal.aborted ||
          !isMountedRef.current ||
          (isApiError(err) && err.code === 'ABORTED')
        ) {
          return;
        }
        const resolved = resolveVoiceError(err);
        setIsOfflineError(resolved.isOffline);
        setErrorSubstate('api_or_recorder');
        setActiveError(resolved.message);
        setFlowState('error');
      } finally {
        if (uploadAbortRef.current === abortController) {
          uploadAbortRef.current = null;
        }
        adapterRef.current.deleteTempFile(result.uri);
      }
    },
    [
      abortInFlightUpload,
      clearRevealTimer,
      onRecordingComplete,
      setActiveError,
      setFlowState,
      startProgressiveReveal,
    ]
  );

  const handleRecorderError = useCallback(
    (error: Error) => {
      setIsOfflineError(false);
      setErrorSubstate('api_or_recorder');
      setActiveError(error.message || 'Không thể ghi âm lúc này.');
      setFlowState('error');
    },
    [setActiveError, setFlowState]
  );

  const handleRetryRecording = useCallback(() => {
    cleanupCapturedTempFile();
    abortInFlightUpload();
    clearRevealTimer();
    draftSaveKey.current = null;
    pendingSingleAttemptRef.current = null;
    savedMultiIndicesRef.current.clear();
    savedMultiItemsRef.current = {};
    deletedMultiIndicesRef.current.clear();
    excludedMultiIndicesRef.current = [];
    editedMultiItemsRef.current = {};
    pendingMultiAttemptsRef.current.clear();
    clearPendingVoiceBatch(accountKey);
    setSavedMultiIndices([]);
    setSavedMultiItems({});
    setDeletedMultiIndices([]);
    setLockedMultiIndices([]);
    setPendingLockedItems({});
    setInitialExcludedMultiIndices([]);
    setInitialEditedMultiItems({});
    setSaveError(null);
    setPendingLargeSingleAmount(null);
    setIsSingleDraftDeleted(false);
    setPendingSingleDate(null);
    setPendingLargeItem(null);
    setIsCapturedFallback(false);
    setIsOfflineError(false);
    setRevealedText('');
    setSpokenAction(null);
    setActiveDraft(null);
    setFlowState('requesting_permission');
    setActiveError(null);
    setErrorSubstate('api_or_recorder');
    void ensureMicPermission(adapterRef.current, true).then((outcome) => {
      if (isMountedRef.current) {
        applyPermissionOutcome(outcome);
      }
    });
  }, [
    abortInFlightUpload,
    applyPermissionOutcome,
    accountKey,
    cleanupCapturedTempFile,
    clearRevealTimer,
    setActiveDraft,
    setActiveError,
    setFlowState,
  ]);

  const handleConfirmDraft = useCallback(
    async (draftToSave: VoiceDraftLike) => {
      if (savingDraftRef.current || isSingleDraftDeleted || !hasValidConfirmableDraft(draftToSave)) {
        return;
      }

      const fallbackDate = auth?.isApiConfigured ? todayInVietnam() : (ledger?.selectedDate ?? todayIsoDate());
      const entry = draftToTransactionInput(draftToSave, fallbackDate);
      const spokenTime = extractExplicitTimeFromDraft(draftToSave);
      const existingAttempt = auth?.isApiConfigured ? pendingSingleAttemptRef.current : null;
      const effectiveSpokenTime = existingAttempt ? existingAttempt.spokenTime : spokenTime;
      const allowLargeOverride =
        !existingAttempt &&
        pendingLargeSingleAmount !== null &&
        pendingLargeSingleAmount === entry.amount;
      let activePayload: TransactionCreate | null = existingAttempt?.payload ?? null;
      savingDraftRef.current = true;
      setIsSavingDraft(true);
      setSaveError(null);
      try {
        // Money for a day that has not come yet is scheduled, not recorded.
        if (!existingAttempt && planEntry && entry.date > todayInVietnam()) {
          const planned = await planEntry(entry);
          if (!planned.ok) {
            if (isMountedRef.current) setSaveError(planned.error);
            return;
          }
        } else if (auth?.isApiConfigured) {
          if (!activePayload) {
            draftSaveKey.current ??= `voice-${Date.now()}-${Math.random().toString(36).slice(2)}`;
            activePayload = {
              kind: entry.kind,
              amount: entry.amount,
              category: entry.categoryId,
              note: entry.note,
              date: entry.date,
              idempotency_key: draftSaveKey.current,
              ...(allowLargeOverride ? { confirm_large_amount: true } : {}),
            };
            pendingSingleAttemptRef.current = {
              payload: activePayload,
              spokenTime: effectiveSpokenTime,
            };
          }
          const created = await auth.apiClient.createTransaction(activePayload);
          pendingSingleAttemptRef.current = null;
          if (!isMountedRef.current) return;
          setPendingSingleDate(null);
          setPendingLargeSingleAmount(null);
          if (created?.id) {
            ledger?.addConfirmedExpense(
              created,
              effectiveSpokenTime ? { time: effectiveSpokenTime } : undefined
            );
          } else {
            ledger?.addTransaction(entry);
          }
          if (entry.kind === 'income') void ledger?.refreshBudgetAndGoal();
        } else {
          if (!isMountedRef.current) return;
          ledger?.addTransaction(entry);
        }
      } catch (error) {
        const isDeletedReplay =
          isApiError(error) && error.code === 'IDEMPOTENCY_KEY_DELETED';
        const isRejected =
          isDeletedReplay || isDefinitiveRejection(error, Boolean(existingAttempt));
        if (isRejected) {
          pendingSingleAttemptRef.current = null;
        }
        if (isMountedRef.current) {
          if (isDeletedReplay) {
            setPendingSingleDate(null);
            setIsSingleDraftDeleted(true);
          } else if (isRejected) {
            setPendingSingleDate(null);
            if (isApiError(error) && error.code === 'LARGE_AMOUNT_CONFIRMATION_REQUIRED') {
              setPendingLargeSingleAmount(activePayload?.amount ?? entry.amount);
            }
          } else if (activePayload) {
            setPendingSingleDate(activePayload.date);
          }
          setSaveError(isApiError(error) ? error.userMessage : 'Không thể lưu khoản này. Vui lòng thử lại.');
        }
        return;
      } finally {
        savingDraftRef.current = false;
        if (isMountedRef.current) setIsSavingDraft(false);
      }
      handleClose();
    },
    [auth, handleClose, isSingleDraftDeleted, ledger, pendingLargeSingleAmount, planEntry, savingDraftRef]
  );

  const handleConfirmMultiple = useCallback(
    async (items: VoiceCaptureDraftItem[], originalIndices?: number[]) => {
      const pairs = items
        .map((item, idx) => ({ item, origIdx: originalIndices?.[idx] ?? idx }))
        .filter(({ item }) => hasValidConfirmableDraft(item));
      if (pairs.length === 0 || savingDraftRef.current) return;
      savingDraftRef.current = true;
      setIsSavingDraft(true);
      setSaveError(null);
      const fallbackDate = auth?.isApiConfigured
        ? todayInVietnam()
        : ledger?.selectedDate || todayIsoDate();
      draftSaveKey.current ??= `voice-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const baseKey = draftSaveKey.current;
      let savedCount = 0;

      try {
        for (const { item, origIdx } of pairs) {
          if (savedMultiIndicesRef.current.has(origIdx)) {
            savedCount += 1;
            continue;
          }
          if (deletedMultiIndicesRef.current.has(origIdx)) {
            continue;
          }
          const entry = draftToTransactionInput(
            {
              kind: item.kind,
              amount: item.amount,
              currency: item.currency,
              category: item.category,
              merchant: item.merchant,
              description: item.description,
              recognized_text: null,
              occurred_on: item.occurred_on,
              timestamp: item.timestamp,
              uncertain_fields: item.uncertain_fields,
              has_low_confidence: item.has_low_confidence,
            },
            fallbackDate
          );

          if (
            planEntry &&
            entry.date > todayInVietnam() &&
            !pendingMultiAttemptsRef.current.has(origIdx)
          ) {
            const planned = await planEntry(entry);
            if (!planned.ok) throw new PlanError(planned.error);
          } else if (auth?.isApiConfigured) {
            const existingAttempt = pendingMultiAttemptsRef.current.get(origIdx);
            const spokenTime = existingAttempt
              ? existingAttempt.spokenTime
              : extractExplicitTimeFromDraft(item);
            const allowLargeOverride =
              !existingAttempt &&
              pendingLargeItem !== null &&
              pendingLargeItem.origIdx === origIdx &&
              pendingLargeItem.amount === entry.amount;
            const payload: TransactionCreate = existingAttempt
              ? existingAttempt.payload
              : {
                  kind: entry.kind,
                  amount: entry.amount,
                  category: entry.categoryId,
                  note: entry.note,
                  date: entry.date,
                  idempotency_key: `${baseKey}-${origIdx}`,
                  ...(allowLargeOverride ? { confirm_large_amount: true } : {}),
                };
            if (!existingAttempt) {
              pendingMultiAttemptsRef.current.set(origIdx, { payload, spokenTime });
            }

            let created: TransactionResponse;
            try {
              created = await auth.apiClient.createTransaction(payload);
            } catch (itemError) {
              const isDeletedReplay =
                isApiError(itemError) && itemError.code === 'IDEMPOTENCY_KEY_DELETED';
              if (isDeletedReplay) {
                pendingMultiAttemptsRef.current.delete(origIdx);
                deletedMultiIndicesRef.current.add(origIdx);
                if (isMountedRef.current) {
                  setLockedMultiIndices((prev) => prev.filter((id) => id !== origIdx));
                  setDeletedMultiIndices((prev) =>
                    prev.includes(origIdx) ? prev : [...prev, origIdx]
                  );
                }
              } else if (isDefinitiveRejection(itemError, Boolean(existingAttempt))) {
                pendingMultiAttemptsRef.current.delete(origIdx);
                if (isMountedRef.current) {
                  setLockedMultiIndices((prev) => prev.filter((id) => id !== origIdx));
                }
              } else if (isMountedRef.current) {
                setLockedMultiIndices((prev) =>
                  prev.includes(origIdx) ? prev : [...prev, origIdx]
                );
              }
              throw new BatchItemError(origIdx, payload.amount, itemError);
            }

            pendingMultiAttemptsRef.current.delete(origIdx);
            const confirmedItem = buildAttemptDisplayItem(activeDraftRef.current, origIdx, {
              payload,
              spokenTime,
            });
            savedMultiItemsRef.current = {
              ...savedMultiItemsRef.current,
              [origIdx]: confirmedItem,
            };
            editedMultiItemsRef.current = {
              ...editedMultiItemsRef.current,
              [origIdx]: confirmedItem,
            };
            if (isMountedRef.current) {
              setLockedMultiIndices((prev) => prev.filter((id) => id !== origIdx));
              setPendingLockedItems(
                buildPendingDisplayItems(activeDraftRef.current, pendingMultiAttemptsRef.current)
              );
              setSavedMultiItems((prev) => ({ ...prev, [origIdx]: confirmedItem }));
              if (pendingLargeItem?.origIdx === origIdx) {
                setPendingLargeItem(null);
              }
              if (created?.id) {
                ledger?.addConfirmedExpense(created, spokenTime ? { time: spokenTime } : undefined);
              } else {
                ledger?.addTransaction(entry);
              }
              if (entry.kind === 'income') void ledger?.refreshBudgetAndGoal();
            }
          } else {
            if (!isMountedRef.current) return;
            ledger?.addTransaction(entry);
          }
          savedMultiIndicesRef.current.add(origIdx);
          if (isMountedRef.current) {
            setSavedMultiIndices((prev) => (prev.includes(origIdx) ? prev : [...prev, origIdx]));
          }
          savedCount += 1;
        }
        excludedMultiIndicesRef.current = [];
        editedMultiItemsRef.current = {};
        savedMultiItemsRef.current = {};
        clearPendingVoiceBatch(accountKey);
        if (!isMountedRef.current) return;
        setPendingLockedItems({});
        setSavedMultiItems({});
        setInitialExcludedMultiIndices([]);
        setInitialEditedMultiItems({});
        ledger?.showSuccessToast(
          pairs.some(({ item }) => item.kind === 'income')
            ? `Đã lưu ${savedCount} khoản thu chi`
            : `Đã lưu ${savedCount} khoản chi vào sổ chi tiêu`
        );
      } catch (caught) {
        const itemFailure = caught instanceof BatchItemError ? caught : null;
        const actualError = itemFailure ? itemFailure.error : caught;
        const nextLargeItem =
          isApiError(actualError) &&
          actualError.code === 'LARGE_AMOUNT_CONFIRMATION_REQUIRED' &&
          itemFailure
            ? { origIdx: itemFailure.origIdx, amount: itemFailure.amount }
            : pendingLargeItem;
        if (isMountedRef.current) {
          setPendingLockedItems(
            buildPendingDisplayItems(activeDraftRef.current, pendingMultiAttemptsRef.current)
          );
        }
        if (accountKey && activeDraftRef.current && pendingMultiAttemptsRef.current.size > 0) {
          savePendingVoiceBatch({
            accountKey,
            draft: activeDraftRef.current,
            draftSaveKey: baseKey,
            savedIndices: [...savedMultiIndicesRef.current],
            deletedIndices: [...deletedMultiIndicesRef.current],
            excludedIndices: [...excludedMultiIndicesRef.current],
            editedItems: { ...editedMultiItemsRef.current },
            pendingAttempts: [...pendingMultiAttemptsRef.current.entries()],
            pendingLargeItem: nextLargeItem,
          });
        } else {
          clearPendingVoiceBatch(accountKey);
        }
        if (isMountedRef.current) {
          if (isApiError(actualError) && actualError.code === 'LARGE_AMOUNT_CONFIRMATION_REQUIRED') {
            if (itemFailure) {
              setPendingLargeItem({ origIdx: itemFailure.origIdx, amount: itemFailure.amount });
            }
          }
          setSaveError(
            isApiError(actualError)
              ? actualError.userMessage
              : actualError instanceof PlanError
                ? actualError.message
                : 'Không thể lưu các khoản này. Vui lòng thử lại.'
          );
        }
        return;
      } finally {
        savingDraftRef.current = false;
        if (isMountedRef.current) setIsSavingDraft(false);
      }
      handleClose();
    },
    [accountKey, auth, handleClose, ledger, pendingLargeItem, planEntry, savingDraftRef]
  );

  const handleBatchStateChange = useCallback(
    (nextState: {
      excludedIndices: number[];
      editedItems: Record<number, VoiceCaptureDraftItem>;
    }) => {
      excludedMultiIndicesRef.current = [...nextState.excludedIndices];
      const nextEditedItems: Record<number, VoiceCaptureDraftItem> = {
        ...nextState.editedItems,
      };
      for (const savedIdx of savedMultiIndicesRef.current) {
        const confirmedItem = savedMultiItemsRef.current[savedIdx];
        if (confirmedItem) {
          nextEditedItems[savedIdx] = confirmedItem;
        }
      }
      editedMultiItemsRef.current = nextEditedItems;
      if (
        accountKey &&
        activeDraftRef.current &&
        draftSaveKey.current &&
        pendingMultiAttemptsRef.current.size > 0
      ) {
        savePendingVoiceBatch({
          accountKey,
          draft: activeDraftRef.current,
          draftSaveKey: draftSaveKey.current,
          savedIndices: [...savedMultiIndicesRef.current],
          deletedIndices: [...deletedMultiIndicesRef.current],
          excludedIndices: excludedMultiIndicesRef.current,
          editedItems: nextEditedItems,
          pendingAttempts: [...pendingMultiAttemptsRef.current.entries()],
          pendingLargeItem,
        });
      }
    },
    [accountKey, pendingLargeItem]
  );

  const handleOpenSettings = useCallback(() => {
    void Linking.openSettings();
  }, []);

  return (
    <SafeAreaView accessibilityViewIsModal style={styles.overlay}>
      <Pressable
        testID="voice-capture-backdrop"
        accessibilityRole="button"
        accessibilityLabel="Đóng ghi âm"
        style={StyleSheet.absoluteFill}
        onPress={handleClose}
      />

      <KeyboardAvoidingView
        testID="voice-capture-sheet"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        onStartShouldSetResponder={() => true}
        style={styles.sheetWrapper}
      >
        {flowState === 'recording' && !isCapturedFallback ? (
          <View style={[styles.recordingContainer, shadows.lg]}>
            <Text style={styles.recordingHint}>
              {isCommand
                ? 'Nói điều bạn cần trợ lý làm (tối đa 30 giây)'
                : 'Nói khoản chi, khoản thu hoặc lịch chi (tối đa 30 giây)'}
            </Text>
            <VoiceRecordingBar
              adapter={adapter}
              onCancel={handleClose}
              onRecordingComplete={(result) => {
                void handleRecordingComplete(result);
              }}
              onError={handleRecorderError}
            />
          </View>
        ) : (
          <ScrollView
            bounces={false}
            contentContainerStyle={styles.cardScrollContent}
            keyboardShouldPersistTaps="handled"
          >
            <View style={[styles.card, shadows.lg]}>
              {isCapturedFallback && (
                <View style={styles.section}>
                  <Text accessibilityRole="header" style={styles.title}>
                    Đã ghi âm xong
                  </Text>
                  <Text style={styles.body}>
                    Bản ghi âm đã sẵn sàng để phân tích ở bước tiếp theo.
                  </Text>
                  <View style={styles.actions}>
                    <Button title="Ghi lại" variant="primary" onPress={handleRetryRecording} />
                    {manualEntryHandler ? (
                      <Button
                        title="Nhập thủ công"
                        variant="outline"
                        onPress={() => handleManualFallback()}
                      />
                    ) : null}
                    <Button title="Đóng" variant="ghost" onPress={handleClose} />
                  </View>
                </View>
              )}

              {!isCapturedFallback && flowState === 'requesting_permission' && (
                <View style={styles.section}>
                  <ActivityIndicator size="small" color={colors.primary} />
                  <Text style={styles.title}>Đang kiểm tra quyền micro…</Text>
                  <Text style={styles.body}>
                    Vui lòng cho phép CARENTA sử dụng micro để ghi khoản thu chi bằng giọng nói.
                  </Text>
                  <Button title="Hủy" variant="outline" onPress={handleClose} />
                </View>
              )}

              {!isCapturedFallback && (flowState === 'uploading' || flowState === 'processing') && (
                <View testID="voice-processing-view" style={styles.section}>
                  <ActivityIndicator size="small" color={colors.primary} />
                  <Text accessibilityRole="header" style={styles.title}>
                    Đang xử lý giọng nói…
                  </Text>
                  <Text style={styles.body}>
                    {isCommand
                      ? 'CARENTA đang nghe yêu cầu của bạn. Âm thanh sẽ được xóa ngay sau khi xử lý.'
                      : 'CARENTA đang chuyển giọng nói thành bản nháp. Âm thanh sẽ được xóa ngay sau khi xử lý.'}
                  </Text>
                  <Button title="Hủy" variant="outline" onPress={handleClose} />
                </View>
              )}

              {!isCapturedFallback && flowState === 'revealing' && (
                <View testID="voice-revealing-view" style={styles.section}>
                  <Text accessibilityRole="header" style={styles.title}>
                    Đã nhận diện giọng nói
                  </Text>
                  <View style={styles.revealBox}>
                    <Text testID="voice-revealing-transcript" style={styles.revealText}>
                      {revealedText || 'Đang hoàn tất bản nháp…'}
                    </Text>
                  </View>
                  <Button title="Hủy" variant="outline" onPress={handleClose} />
                </View>
              )}

              {!isCapturedFallback && !onDraftReady && flowState === 'review' && activeDraft && spokenAction && appActions ? (
                <View testID="voice-spoken-plan" style={styles.planSection}>
                  <Text accessibilityRole="header" style={styles.title}>
                    {spokenTitle(spokenAction.action)[0]}
                  </Text>
                  <View style={styles.revealBox}>
                    <Text style={styles.revealText}>{activeDraft.recognized_text}</Text>
                  </View>
                  <ActionCard
                    key={spokenAction.id}
                    action={spokenAction.action}
                    actionId={spokenAction.id}
                    actions={appActions}
                    source="voice"
                    onDone={() => {
                      ledger?.showSuccessToast(spokenTitle(spokenAction.action)[1]);
                      handleClose();
                    }}
                    onCancel={handleClose}
                  />
                  {activeDraft.amount !== null ? (
                    <Button
                      testID="voice-single-entry"
                      title="Chỉ ghi một khoản hôm nay"
                      variant="ghost"
                      onPress={() => {
                        setActiveDraft({ ...activeDraft, occurred_on: planner?.today ?? activeDraft.occurred_on });
                        setSpokenAction(null);
                      }}
                    />
                  ) : null}
                </View>
              ) : null}

              {!isCapturedFallback && !onDraftReady && flowState === 'review' && activeDraft && !(spokenAction && appActions) && (
                <VoiceDraftReviewSheet
                  key={`review-${draftVersion}`}
                  draft={activeDraft}
                  saving={isSavingDraft}
                  saveError={saveError}
                  confirmDisabled={isSingleDraftDeleted}
                  fallbackDate={
                    auth?.isApiConfigured ? undefined : ledger?.selectedDate || todayIsoDate()
                  }
                  frozenFallbackDate={pendingSingleDate}
                  resolveFallbackDate={auth?.isApiConfigured ? todayInVietnam : undefined}
                  needsLargeConfirmation={
                    pendingLargeSingleAmount !== null &&
                    pendingLargeSingleAmount === activeDraft.amount
                  }
                  savedIndices={savedMultiIndices}
                  deletedIndices={deletedMultiIndices}
                  pendingIndices={lockedMultiIndices}
                  pendingItems={pendingLockedItems}
                  savedItems={savedMultiItems}
                  initialExcludedIndices={initialExcludedMultiIndices}
                  initialEditedItems={initialEditedMultiItems}
                  pendingLargeItem={pendingLargeItem}
                  onConfirm={(draft) => void handleConfirmDraft(draft)}
                  onConfirmMultiple={(items, indices) => void handleConfirmMultiple(items, indices)}
                  onBatchStateChange={handleBatchStateChange}
                  onEditManual={manualEntryHandler ? handleManualFallback : undefined}
                  onCancel={handleClose}
                />
              )}

              {!isCapturedFallback &&
                flowState === 'error' &&
                errorSubstate === 'permission_denied' && (
                  <View style={styles.section}>
                    <Text accessibilityRole="header" style={styles.title}>
                      Cần quyền truy cập micro
                    </Text>
                    <Text style={styles.body}>
                      CARENTA cần quyền micro để ghi khoản thu chi bằng giọng nói. Bạn có thể thử lại hoặc nhập thủ công.
                    </Text>
                    <View style={styles.actions}>
                      <Button title="Thử lại" variant="primary" onPress={handleRetryRecording} />
                      {manualEntryHandler ? (
                        <Button
                          title="Nhập thủ công"
                          variant="outline"
                          onPress={() => handleManualFallback()}
                        />
                      ) : null}
                      <Button title="Đóng" variant="ghost" onPress={handleClose} />
                    </View>
                  </View>
                )}

              {!isCapturedFallback &&
                flowState === 'error' &&
                errorSubstate === 'permission_blocked' && (
                  <View style={styles.section}>
                    <Text accessibilityRole="header" style={styles.title}>
                      Quyền micro đã bị chặn
                    </Text>
                    <Text style={styles.body}>
                      Hãy mở Cài đặt thiết bị để cấp quyền micro cho CARENTA, hoặc chuyển sang nhập thủ công.
                    </Text>
                    <View style={styles.actions}>
                      <Button
                        title="Mở cài đặt"
                        variant="primary"
                        onPress={handleOpenSettings}
                      />
                      <Button
                        title="Thử lại"
                        variant="secondary"
                        onPress={handleRetryRecording}
                      />
                      {manualEntryHandler ? (
                        <Button
                          title="Nhập thủ công"
                          variant="outline"
                          onPress={() => handleManualFallback()}
                        />
                      ) : null}
                      <Button title="Đóng" variant="ghost" onPress={handleClose} />
                    </View>
                  </View>
                )}

              {!isCapturedFallback &&
                flowState === 'error' &&
                errorSubstate === 'api_or_recorder' && (
                  <View testID="voice-error-view" style={styles.section}>
                    <Text accessibilityRole="header" style={styles.title}>
                      {isOfflineError
                        ? 'Không có kết nối mạng'
                        : 'Không thể xử lý giọng nói'}
                    </Text>
                    <Text testID="voice-error-message" style={styles.body}>
                      {activeErrorMessage ?? 'Đã xảy ra lỗi khi xử lý giọng nói.'}
                    </Text>
                    <View style={styles.actions}>
                      <Button title="Thử lại" variant="primary" onPress={handleRetryRecording} />
                      {manualEntryHandler ? (
                        <Button
                          title="Nhập thủ công"
                          variant="outline"
                          onPress={() => handleManualFallback()}
                        />
                      ) : null}
                      <Button title="Đóng" variant="ghost" onPress={handleClose} />
                    </View>
                  </View>
                )}
            </View>
          </ScrollView>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function ExpoVoiceCaptureModalBody(props: Omit<VoiceCaptureModalBodyProps, 'adapter'>) {
  const adapter = useExpoVoiceRecorderAdapter();
  return <VoiceCaptureModalBody adapter={adapter} {...props} />;
}

export function VoiceCaptureModal({
  visible,
  onClose,
  adapter,
  parseVoiceCapture,
  onRecordingComplete,
  onDraftReady,
  onOpenManualEntry,
}: VoiceCaptureModalProps) {
  const voiceContext = useOptionalVoiceCapture();
  const isModalVisible = visible ?? voiceContext?.isVoiceCaptureOpen ?? false;
  const savingDraftRef = useRef(false);
  const close = onClose ?? voiceContext?.closeVoiceCapture;
  const handleClose = useCallback(() => {
    if (!savingDraftRef.current) close?.();
  }, [close]);

  return (
    <Modal
      testID="voice-capture-modal"
      visible={isModalVisible}
      transparent
      animationType="fade"
      onRequestClose={handleClose}
    >
      {isModalVisible ? (
        adapter ? (
          <VoiceCaptureModalBody
            adapter={adapter}
            savingDraftRef={savingDraftRef}
            parseVoiceCapture={parseVoiceCapture}
            onClose={handleClose}
            onRecordingComplete={onRecordingComplete}
            onDraftReady={onDraftReady}
            onOpenManualEntry={onOpenManualEntry}
          />
        ) : (
          <ExpoVoiceCaptureModalBody
            savingDraftRef={savingDraftRef}
            parseVoiceCapture={parseVoiceCapture}
            onClose={handleClose}
            onRecordingComplete={onRecordingComplete}
            onDraftReady={onDraftReady}
            onOpenManualEntry={onOpenManualEntry}
          />
        )
      ) : null}
    </Modal>
  );
}

const makeStyles = (colors: ReturnType<typeof useComponentColors>) => StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: colors.overlay,
    justifyContent: 'flex-end',
    padding: spacing.lg,
  },
  sheetWrapper: {
    width: '100%',
    maxHeight: '90%',
  },
  cardScrollContent: {
    flexGrow: 0,
  },
  recordingContainer: {
    backgroundColor: colors.surfaceCard,
    borderRadius: radius.xl,
    padding: spacing.md,
    gap: spacing.sm,
  },
  recordingHint: {
    ...typography.captionBold,
    color: colors.muted,
    textAlign: 'center',
  },
  card: {
    backgroundColor: colors.surfaceCard,
    borderRadius: radius.xl,
    padding: spacing.xl,
  },
  section: {
    gap: spacing.md,
  },
  title: {
    ...typography.heading,
    color: colors.text,
  },
  body: {
    ...typography.body,
    color: colors.muted,
  },
  planSection: {
    gap: spacing.md,
  },
  revealBox: {
    backgroundColor: colors.primaryTint,
    borderRadius: radius.md,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.primaryLight,
  },
  revealText: {
    ...typography.subheading,
    color: colors.text,
  },
  actions: {
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
});

export default VoiceCaptureModal;
