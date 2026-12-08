import type { TransactionCreate, VoiceDraftLike } from '../api/contracts';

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
  readonly pendingAttempts: [number, PendingVoiceBatchAttempt][];
  readonly pendingLargeItem: { origIdx: number; amount: number } | null;
}

let activeRecord: PendingVoiceBatchRecord | null = null;

export function savePendingVoiceBatch(record: PendingVoiceBatchRecord): void {
  activeRecord = {
    accountKey: record.accountKey,
    draft: record.draft,
    draftSaveKey: record.draftSaveKey,
    savedIndices: [...record.savedIndices],
    deletedIndices: [...record.deletedIndices],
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

export function getPendingVoiceBatch(accountKey: string | null): PendingVoiceBatchRecord | null {
  if (!accountKey || !activeRecord) {
    return null;
  }
  return activeRecord.accountKey === accountKey ? activeRecord : null;
}

export function clearPendingVoiceBatch(accountKey?: string | null): void {
  if (!activeRecord) {
    return;
  }
  if (!accountKey || activeRecord.accountKey === accountKey) {
    activeRecord = null;
  }
}
