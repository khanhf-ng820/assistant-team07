import { useCallback, useMemo } from 'react';
import { useOptionalPlanner } from '../planner/PlannerContext';
import { useOptionalSession } from '../session/SessionContext';
import type { StudentProfileData } from './studentProfile';

/**
 * The profile and how to save it. Once the monthly pay is set, its amount is the income: two copies of
 * the same number would drift apart. Null outside a session.
 */
export function useStudentProfile(): {
  readonly profile: StudentProfileData;
  readonly save: (profile: StudentProfileData) => Promise<void>;
} | null {
  const session = useOptionalSession();
  const planner = useOptionalPlanner();
  const saved = session?.profile ?? null;
  const salary = planner?.salary ?? null;
  const saveProfile = session?.saveProfile;
  const saveFixedItem = planner?.saveFixedItem;

  const profile = useMemo(
    () => (saved && salary ? { ...saved, monthlyIncomeVnd: salary.amountVnd } : saved),
    [salary, saved]
  );
  const save = useCallback(
    async (next: StudentProfileData) => {
      if (!saveProfile) throw new Error('Chưa lưu được hồ sơ. Vui lòng thử lại.');
      if (salary && saveFixedItem && next.monthlyIncomeVnd !== salary.amountVnd) {
        const result = await saveFixedItem({ ...salary, amountVnd: next.monthlyIncomeVnd });
        if (!result.ok) throw new Error(result.error);
      }
      await saveProfile(next);
    },
    [salary, saveFixedItem, saveProfile]
  );
  return useMemo(() => (profile ? { profile, save } : null), [profile, save]);
}
