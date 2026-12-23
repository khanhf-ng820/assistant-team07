import { useRef, useState } from 'react';
import type { WriteResult } from '../../planner/types';

const FAILED = 'Chưa lưu được. Vui lòng thử lại.';

/** Busy and error state of something the student confirms once; `onDone` runs when it worked. */
export function useSubmit(onDone?: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // State updates one render late, so a double tap needs its own guard.
  const isSubmitting = useRef(false);
  const submit = async (action: () => Promise<WriteResult>) => {
    if (isSubmitting.current) return;
    isSubmitting.current = true;
    setBusy(true);
    setError(null);
    const result = await action().catch((): WriteResult => ({ ok: false, error: FAILED }));
    isSubmitting.current = false;
    setBusy(false);
    if (result.ok) onDone?.();
    else setError(result.error);
  };
  return { busy, error, setError, submit };
}
