import { useRouter } from 'expo-router';
import { ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { HomeAiHubSection } from '../../src/components/dashboard/HomeAiHubSection';
import { useThemeMode } from '../../src/context/ThemeContext';

export default function MenuScreen() {
  const router = useRouter();
  const { palette } = useThemeMode();

  return (
    <SafeAreaView edges={['top']} style={[styles.screen, { backgroundColor: palette.background }]}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false} testID="menu-screen-scroll">
        <HomeAiHubSection
          onAskAiPress={() => router.push('/ai-chat')}
          onScanReceiptPress={() => router.push('/capture/ocr')}
          onVoicePress={() => router.push('/capture/voice')}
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
