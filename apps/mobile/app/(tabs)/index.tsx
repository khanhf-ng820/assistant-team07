import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { HomeAiHubSection } from '../../src/components/dashboard/HomeAiHubSection';
import { useOptionalLedger } from '../../src/context/LedgerContext';
import { useThemeMode } from '../../src/context/ThemeContext';
import { useOptionalVoiceCapture } from '../../src/context/VoiceCaptureContext';
import { useOptionalPlanner } from '../../src/planner/PlannerContext';

export default function MenuScreen() {
  const router = useRouter();
  const { palette } = useThemeMode();
  const ledger = useOptionalLedger();
  const voice = useOptionalVoiceCapture();
  const today = useOptionalPlanner()?.today;
  const setSelectedDate = ledger?.setSelectedDate;

  // The day picked on the calendar is not visible here, so a manual entry from Menu starts at today.
  useFocusEffect(
    useCallback(() => {
      if (today) setSelectedDate?.(today);
    }, [setSelectedDate, today])
  );

  return (
    <SafeAreaView edges={['top']} style={[styles.screen, { backgroundColor: palette.background }]}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false} testID="menu-screen-scroll">
        <HomeAiHubSection
          onAskAiPress={() => router.push('/ai-chat')}
          onAskPlanPress={() => router.push({ pathname: '/ai-chat', params: { say: 'Lập kế hoạch giúp mình' } })}
          onScanReceiptPress={() => router.push('/capture/ocr')}
          onVoicePress={() => (voice ? voice.openVoiceCapture() : router.push('/capture/voice'))}
          onManualPress={() => router.push('/capture/manual')}
          onTransportPress={() => router.push('/transport')}
          onSeeAllTipsPress={() => router.push('/reports')}
          onSeeAllTransactionsPress={() => router.push('/transactions')}
          onNotificationsPress={() => router.push('/notifications')}
          onProfilePress={() => router.push('/profile')}
          onWalletPress={() => router.push('/onboarding')}
        />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingBottom: 48 },
});
