import { formatVietnamTimeFromTimestamp, todayInVietnamIso } from '../../types/aiDraft';
import type { CategoryId } from '../../types/transaction';
import { parseExpenseNotification, type RawAndroidNotification } from './parser';
import { getNotificationSourceByPackage, type NotificationSourceId } from './sources';

export const TRAY_RETENTION_MS = 24 * 60 * 60 * 1000;
export const TRAY_MAX_ITEMS = 20;
export const DEFAULT_DEDUP_WINDOW_MS = 2 * 60 * 1000;
/**
 * Supported out-of-order / delayed-delivery retention bound in multiples of `dedupWindowMs`
 * (default: 4 minutes). Duplicate matching itself remains `<= dedupWindowMs` on `postTime`.
 */
export const FINGERPRINT_RETENTION_MULTIPLIER = 2;

export interface NotificationCaptureDraft {
  readonly draftId: string;
  readonly sourceId: NotificationSourceId;
  readonly sourceLabel: string;
  readonly packageName: string;
  readonly kind: 'expense';
  readonly amount: number;
  readonly category: CategoryId;
  readonly categoryLabel: string;
  readonly note: string;
  /** Local ISO date in Asia/Ho_Chi_Minh ('YYYY-MM-DD'). */
  readonly date: string;
  /** Local clock time in Asia/Ho_Chi_Minh ('HH:mm'). */
  readonly time: string;
  readonly postTime: number;
  readonly capturedAtMs?: number;
  readonly idempotency_key: string;
}

export interface DedupFingerprintEntry {
  readonly fingerprint: string;
  readonly postTime: number;
}

export interface NotificationCaptureTrayState {
  readonly items: readonly NotificationCaptureDraft[];
  readonly recentFingerprints: readonly DedupFingerprintEntry[];
}

export type NotificationIgnoreReason =
  | 'not_allowlisted'
  | 'source_disabled'
  | 'not_expense'
  | 'duplicate';

export type NotificationEvaluationResult =
  | {
      readonly status: 'captured';
      readonly draft: NotificationCaptureDraft;
      readonly tray: NotificationCaptureTrayState;
    }
  | {
      readonly status: 'ignored';
      readonly reason: NotificationIgnoreReason;
      readonly tray: NotificationCaptureTrayState;
    };

export interface EvaluateNotificationOptions {
  readonly enabledPackages: ReadonlySet<string> | readonly string[];
  readonly tray: NotificationCaptureTrayState;
  /** Epoch milliseconds in the same clock domain as `payload.postTime` (do not pass monotonic uptime). */
  readonly nowMs?: number;
  readonly dedupWindowMs?: number;
}

/** Dual 32-bit FNV-1a hash producing a deterministic 16-char lowercase hex string. */
function hashHex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${part1}${part2}`;
}

export function createEmptyNotificationCaptureTray(): NotificationCaptureTrayState {
  return { items: [], recentFingerprints: [] };
}

/** Clears all local capture drafts and dedup fingerprints on sign-out (#208). */
export function clearNotificationCaptureTray(): NotificationCaptureTrayState {
  return createEmptyNotificationCaptureTray();
}

/**
 * Prunes expired/overflow drafts and dedup fingerprints older than
 * `FINGERPRINT_RETENTION_MULTIPLIER * dedupWindowMs`.
 * `nowMs` must be epoch milliseconds (same clock domain as `payload.postTime`).
 */
export function pruneNotificationCaptureTray(
  tray: NotificationCaptureTrayState,
  nowMs: number,
  dedupWindowMs: number = DEFAULT_DEDUP_WINDOW_MS
): NotificationCaptureTrayState {
  const items = tray.items
    .filter((item) => {
      const ageMs = nowMs - (item.capturedAtMs ?? item.postTime);
      return ageMs >= 0 && ageMs <= TRAY_RETENTION_MS;
    })
    .slice()
    .sort((a, b) => b.postTime - a.postTime)
    .slice(0, TRAY_MAX_ITEMS);

  const recentFingerprints = tray.recentFingerprints.filter(
    (entry) => Math.abs(nowMs - entry.postTime) <= dedupWindowMs * FINGERPRINT_RETENTION_MULTIPLIER
  );

  return { items, recentFingerprints };
}

export function removeNotificationCaptureDraft(
  tray: NotificationCaptureTrayState,
  draftId: string
): NotificationCaptureTrayState {
  return {
    items: tray.items.filter((item) => item.draftId !== draftId),
    recentFingerprints: tray.recentFingerprints,
  };
}

export function evaluateNotificationCapture(
  payload: RawAndroidNotification,
  options: EvaluateNotificationOptions
): NotificationEvaluationResult {
  const latestCapturedAt = options.tray.items.reduce(
    (max, item) => Math.max(max, item.capturedAtMs ?? item.postTime),
    payload.postTime
  );
  const nowMs = options.nowMs ?? latestCapturedAt;
  const dedupWindowMs = options.dedupWindowMs ?? DEFAULT_DEDUP_WINDOW_MS;
  const prunedTray = pruneNotificationCaptureTray(options.tray, nowMs, dedupWindowMs);

  const source = getNotificationSourceByPackage(payload.packageName);
  if (!source) {
    return { status: 'ignored', reason: 'not_allowlisted', tray: prunedTray };
  }

  const enabledSet =
    options.enabledPackages instanceof Set
      ? options.enabledPackages
      : new Set(options.enabledPackages);
  if (!enabledSet.has(payload.packageName)) {
    return { status: 'ignored', reason: 'source_disabled', tray: prunedTray };
  }

  const parsed = parseExpenseNotification(payload, source);
  if (!parsed) {
    return { status: 'ignored', reason: 'not_expense', tray: prunedTray };
  }

  const rawFingerprint = `${payload.packageName}|${parsed.amount}|${parsed.normalizedText}`;
  const fingerprint = hashHex(rawFingerprint);
  const isDuplicate = options.tray.recentFingerprints.some(
    (entry) =>
      entry.fingerprint === fingerprint &&
      Math.abs(payload.postTime - entry.postTime) <= dedupWindowMs
  );
  if (isDuplicate) {
    return { status: 'ignored', reason: 'duplicate', tray: prunedTray };
  }

  const idempotencyKey = `notif-${source.id}-${hashHex(`${rawFingerprint}|${payload.postTime}`)}`;
  const postDate = new Date(payload.postTime);
  const draft: NotificationCaptureDraft = {
    draftId: idempotencyKey,
    sourceId: source.id,
    sourceLabel: source.displayName,
    packageName: payload.packageName,
    kind: 'expense',
    amount: parsed.amount,
    category: parsed.category,
    categoryLabel: parsed.categoryLabel,
    note: parsed.note,
    date: todayInVietnamIso(postDate),
    time: formatVietnamTimeFromTimestamp(postDate.toISOString()) ?? '00:00',
    postTime: payload.postTime,
    capturedAtMs: nowMs,
    idempotency_key: idempotencyKey,
  };

  const nextTray = pruneNotificationCaptureTray(
    {
      items: [draft, ...prunedTray.items],
      recentFingerprints: [
        ...prunedTray.recentFingerprints,
        { fingerprint, postTime: payload.postTime },
      ],
    },
    nowMs,
    dedupWindowMs
  );

  return { status: 'captured', draft, tray: nextTray };
}
