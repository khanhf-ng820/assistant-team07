import { useCallback } from 'react';
import { useOptionalAuth } from '../auth/AuthContext';
import { useOptionalLedger } from '../context/LedgerContext';
import type { CategoryId, TransactionKind } from '../types/transaction';

export interface EntryInput {
  /** Repeating a write with the same key never records the money twice. */
  readonly key: string;
  readonly kind: TransactionKind;
  readonly amountVnd: number;
  readonly categoryId: CategoryId;
  readonly note: string;
  readonly date: string;
  readonly time?: string;
  /** The student saw the large-amount warning and confirmed again. */
  readonly confirmLargeAmount?: boolean;
}

function currentTime(): string {
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh',
  }).format(new Date());
}

/** Writes one confirmed entry: through FastAPI when configured (ADR-0001), else to the device ledger. */
export function useRecordEntry() {
  const auth = useOptionalAuth();
  const ledger = useOptionalLedger();
  const addTransaction = ledger?.addTransaction;
  const addConfirmedExpense = ledger?.addConfirmedExpense;
  const refreshBudgetAndGoal = ledger?.refreshBudgetAndGoal;
  const apiClient = auth?.isApiConfigured ? auth.apiClient : null;

  return useCallback(
    async (entry: EntryInput): Promise<void> => {
      if (!addTransaction || !addConfirmedExpense) throw new Error('Sổ chi tiêu chưa sẵn sàng.');
      const categoryId = entry.kind === 'income' ? 'other' : entry.categoryId;
      const time = entry.time ?? currentTime();
      if (!apiClient) {
        addTransaction({
          id: entry.key, kind: entry.kind, amount: entry.amountVnd, categoryId, note: entry.note, date: entry.date, time,
        });
        return;
      }
      const saved = await apiClient.createTransaction({
        kind: entry.kind, amount: entry.amountVnd, category: categoryId, note: entry.note, date: entry.date,
        idempotency_key: entry.key,
        ...(entry.confirmLargeAmount ? { confirm_large_amount: true } : {}),
      });
      addConfirmedExpense(saved, { time });
      if (entry.kind === 'income') await refreshBudgetAndGoal?.();
    },
    [addConfirmedExpense, addTransaction, apiClient, refreshBudgetAndGoal]
  );
}
