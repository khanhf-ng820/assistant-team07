import { useCallback, useRef } from 'react';
import { useFocusEffect, useIsFocused, useRouter } from 'expo-router';
import { PiggyBankScreen } from '../../src/components/PiggyBankScreen';
import { useLedger } from '../../src/context/LedgerContext';

export default function SavingsScreen() {
  const router = useRouter();
  const isFocused = useIsFocused();
  const { refreshBudgetAndGoal } = useLedger();
  const hasMountedRef = useRef(false);

  useFocusEffect(
    useCallback(() => {
      if (!hasMountedRef.current) {
        hasMountedRef.current = true;
        return;
      }
      void refreshBudgetAndGoal();
    }, [refreshBudgetAndGoal])
  );

  return <PiggyBankScreen isFocused={isFocused} onOpenFinancialSetup={() => router.push('/onboarding')} />;
}
