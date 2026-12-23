import { useCallback, useState } from 'react';
import { newMovementKey } from '../../context/LedgerContext';

/**
 * The idempotency key of one savings form. It stays the same for a retry, so a lost answer never
 * moves the money twice; call `renew` when the student changes what is being confirmed.
 */
export function useMovementKey(): { readonly key: string; readonly renew: () => void } {
  const [key, setKey] = useState(newMovementKey);
  const renew = useCallback(() => setKey(newMovementKey()), []);
  return { key, renew };
}
