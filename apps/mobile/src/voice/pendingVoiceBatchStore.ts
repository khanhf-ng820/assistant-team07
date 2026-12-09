import type { TransactionCreate, VoiceCaptureDraftItem, VoiceDraftLike } from '../api/contracts';

export interface PendingVoiceBatchAttempt {
  readonly payload: TransactionCreate;
  readonly spokenTime?: string;
}

export interface PendingVoiceBatchRecord {
  readonly accountKey: string;
  readonly draft: VoiceDraftLike;
  readonly draftSaveKey: string;
  readonly savedIndices: number[];
  readonly deletedIndices: number[];
  readonly excludedIndices: number[];
  readonly editedItems: Record<number, VoiceCaptureDraftItem>;
  readonly pendingAttempts: [number, PendingVoiceBatchAttempt][];
  readonly pendingLargeItem: { origIdx: number; amount: number } | null;
}

const recordsByAccount = new Map<string, PendingVoiceBatchRecord>();

function cloneDraftItem(item: VoiceCaptureDraftItem): VoiceCaptureDraftItem {
  return {
    ...item,
    uncertain_fields: [...item.uncertain_fields],
  };
}

function cloneDraft(draft: VoiceDraftLike): VoiceDraftLike {
  return {
    ...draft,
    uncertain_fields: [...draft.uncertain_fields],
    items: draft.items ? draft.items.map(cloneDraftItem) : undefined,
  };
}

function cloneEditedItems(
  editedItems: Record<number, VoiceCaptureDraftItem>
): Record<number, VoiceCaptureDraftItem> {
  const copy: Record<number, VoiceCaptureDraftItem> = {};
  for (const [key, item] of Object.entries(editedItems)) {
    copy[Number(key)] = cloneDraftItem(item);
  }
  return copy;
}

function cloneRecord(record: PendingVoiceBatchRecord): PendingVoiceBatchRecord {
  return {
    accountKey: record.accountKey,
    draft: cloneDraft(record.draft),
    draftSaveKey: record.draftSaveKey,
    savedIndices: [...record.savedIndices],
    deletedIndices: [...record.deletedIndices],
    excludedIndices: [...record.excludedIndices],
    editedItems: cloneEditedItems(record.editedItems),
    pendingAttempts: record.pendingAttempts.map(([idx, attempt]) => [
      idx,
      {
        payload: { ...attempt.payload },
        spokenTime: attempt.spokenTime,
      },
    ]),
    pendingLargeItem: record.pendingLargeItem ? { ...record.pendingLargeItem } : null,
  };
}

export function resolveVoiceAccountKey(
  auth?: { student?: { id?: string } | null; status?: string } | null
): string | null {
  return auth?.student?.id ?? (auth?.status === 'local_dev' ? 'local_dev' : null);
}

export function savePendingVoiceBatch(record: PendingVoiceBatchRecord): void {
  if (!record.accountKey) {
    return;
  }
  recordsByAccount.set(record.accountKey, cloneRecord(record));
}

export function getPendingVoiceBatch(accountKey: string | null): PendingVoiceBatchRecord | null {
  if (!accountKey) {
    return null;
  }
  const existing = recordsByAccount.get(accountKey);
  return existing ? cloneRecord(existing) : null;
}

export function hasPendingVoiceBatch(accountKey: string | null): boolean {
  if (!accountKey) {
    return false;
  }
  const existing = recordsByAccount.get(accountKey);
  return Boolean(existing && existing.pendingAttempts.length > 0);
}

export function clearPendingVoiceBatch(accountKey?: string | null): void {
  if (accountKey === undefined) {
    recordsByAccount.clear();
    return;
  }
  if (accountKey) {
    recordsByAccount.delete(accountKey);
  }
}
