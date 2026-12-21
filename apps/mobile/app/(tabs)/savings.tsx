import { useCallback, useRef } from 'react';
import { useFocusEffect } from 'expo-router';
import { PiggyBankScreen } from '../../src/components/PiggyBankScreen';
import { useLedger } from '../../src/context/LedgerContext';

export default function SavingsScreen() {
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

  return <PiggyBankScreen />;
}
