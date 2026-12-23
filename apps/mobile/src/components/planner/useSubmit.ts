import { useRef, useState } from 'react';
import type { WriteResult } from '../../planner/types';

/** Busy and error state of a form that saves once and closes when that worked. */
export function useSubmit(onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // State updates one render late, so a double tap needs its own guard.
  const isSubmitting = useRef(false);
  const submit = async (action: () => Promise<WriteResult>) => {
    if (isSubmitting.current) return;
    isSubmitting.current = true;
    setBusy(true);
    setError(null);
    const result = await action();
    isSubmitting.current = false;
    setBusy(false);
    if (result.ok) onDone();
    else setError(result.error);
  };
  return { busy, error, setError, submit };
}
