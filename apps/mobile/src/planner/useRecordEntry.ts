import { useCallback, useEffect, useRef } from 'react';
import { isApiError } from '../api/errors';
import { useOptionalAuth } from '../auth/AuthContext';
import { BUDGET_READ_ONLY_MESSAGE, useOptionalLedger } from '../context/LedgerContext';
import type { CategoryId, TransactionKind } from '../types/transaction';
import type { WriteResult } from './types';

export interface EntryInput {
  /** Repeating a write with the same key never records the money twice. */
  readonly key: string;
  readonly kind: TransactionKind;
  readonly amountVnd: number;
  readonly categoryId: CategoryId;
  readonly note: string;
  readonly date: string;
  readonly time?: string;
  /** Monthly pay or a monthly bill. */
  readonly fixed?: boolean;
  /** The student saw the large-amount warning and confirmed again. */
  readonly confirmLargeAmount?: boolean;
}

function currentTime(): string {
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh',
  }).format(new Date());
}

export function toWriteFailure(error: unknown, fallback: string): Extract<WriteResult, { ok: false }> {
  if (!isApiError(error)) return { ok: false, error: fallback };
  return {
    ok: false,
    error: error.userMessage,
    code: error.code,
    ...(error.code === 'LARGE_AMOUNT_CONFIRMATION_REQUIRED' ? { needsLargeConfirmation: true } : {}),
  };
}

/**
 * Writes one confirmed entry: through FastAPI when configured (ADR-0001), else to the device ledger.
 * Every planner, chat and voice-action write goes through here, so the read-only and large-amount
 * rules are the same for all of them.
 */
export function useRecordEntry(): (entry: EntryInput) => Promise<WriteResult> {
  const auth = useOptionalAuth();
  const ledger = useOptionalLedger();
  // Read at call time: a queue of entries must notice when the budget becomes read-only half-way.
  const latest = useRef({ auth, ledger });
  useEffect(() => {
    latest.current = { auth, ledger };
  }, [auth, ledger]);

  return useCallback(async (entry) => {
    const { auth: currentAuth, ledger: currentLedger } = latest.current;
    if (!currentLedger) return { ok: false, error: 'Sổ chi tiêu chưa sẵn sàng.' };
    if (currentLedger.isBudgetReadOnly) return { ok: false, error: BUDGET_READ_ONLY_MESSAGE };
    const categoryId = entry.kind === 'income' ? 'other' : entry.categoryId;
    const time = entry.time ?? currentTime();
    if (!currentAuth?.isApiConfigured) {
      currentLedger.addTransaction({
        id: entry.key, kind: entry.kind, amount: entry.amountVnd, categoryId, note: entry.note, date: entry.date, time,
        ...(entry.fixed ? { fixed: true } : {}),
      });
      return { ok: true };
    }
    try {
      const saved = await currentAuth.apiClient.createTransaction({
        kind: entry.kind, amount: entry.amountVnd, category: categoryId, note: entry.note, date: entry.date,
        idempotency_key: entry.key,
        ...(entry.confirmLargeAmount ? { confirm_large_amount: true } : {}),
        ...(entry.fixed ? { is_fixed: true } : {}),
      });
      currentLedger.addConfirmedExpense(saved, { time });
    } catch (error) {
      return toWriteFailure(error, 'Chưa lưu được khoản này. Vui lòng thử lại.');
    }
    // A paid bill also leaves the protected money, which only the server's summary shows.
    if (entry.kind === 'income' || entry.fixed) await latest.current.ledger?.refreshBudgetAndGoal();
    return { ok: true };
  }, []);
}
