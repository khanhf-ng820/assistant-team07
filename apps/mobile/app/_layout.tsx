import { Stack, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider, useAuth } from '../src/auth/AuthContext';
import { ThemeProvider, useThemeMode } from '../src/context/ThemeContext';
import { Toast } from '../src/components/Toast';
import { AiConfirmationModal } from '../src/components/ai-confirmation/AiConfirmationModal';
import { DayTransactionsSheet } from '../src/components/calendar/DayTransactionsSheet';
import { PermissionPromptModal } from '../src/components/capture/PermissionPromptModal';
import { ManualEntryModal } from '../src/components/manual-entry/ManualEntryModal';
import { BudgetRecoveryModal } from '../src/components/notifications/BudgetRecoveryModal';
import { NotificationSettingsModal } from '../src/components/notifications/NotificationSettingsModal';
import { VoiceCaptureModal } from '../src/components/voice/VoiceCaptureModal';
import { CaptureProvider } from '../src/context/CaptureContext';
import { SignInGate } from '../src/components/SignInGate';
import { LedgerProvider, useLedger } from '../src/context/LedgerContext';
import { HabitNotificationLink } from '../src/habits/HabitNotificationLink';
import { NotificationProvider } from '../src/context/NotificationContext';
import { TransportProvider } from '../src/context/TransportContext';
import { VoiceCaptureProvider } from '../src/context/VoiceCaptureContext';
import { type } from '../src/theme';

function RootOverlays() {
  const router = useRouter();
  const { toastMessage, dismissToast } = useLedger();

  return (
    <>
      <DayTransactionsSheet />
      <ManualEntryModal />
      <AiConfirmationModal onNavigateToStats={() => router.replace('/stats')} />
      <Toast
        visible={Boolean(toastMessage)}
        message={toastMessage ?? ''}
        type="success"
        duration={3000}
        onDismiss={dismissToast}
      />
    </>
  );
}

function ThemedStatusBar() {
  const { palette } = useThemeMode();
  return <StatusBar style={palette.statusBarStyle} />;
}

function AuthGate() {
  const { status } = useAuth();
  const { palette } = useThemeMode();
  const router = useRouter();
  if (status === 'restoring') {
    return (
      <View style={[styles.center, { backgroundColor: palette.background }]}>
        <Text
          accessibilityLiveRegion="polite"
          style={[styles.restoringText, { color: palette.muted }]}
        >
          Đang khôi phục phiên đăng nhập…
        </Text>
      </View>
    );
  }
  if (status === 'signed_out') {
    return <SignInGate />;
  }
  return (
    <LedgerProvider>
      <NotificationProvider>
        <VoiceCaptureProvider>
          <CaptureProvider
            onOcrGranted={() => router.push('/capture/ocr')}
            onVoiceGranted={() => router.push('/capture/voice')}
          >
            <TransportProvider>
              <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: palette.background } }} />
              <RootOverlays />
              <PermissionPromptModal />
              <BudgetRecoveryModal />
              <NotificationSettingsModal />
              <VoiceCaptureModal />
            </TransportProvider>
          </CaptureProvider>
        </VoiceCaptureProvider>
      </NotificationProvider>
    </LedgerProvider>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ThemeProvider initialMode="dark">
        <ThemedStatusBar />
        <AuthProvider>
          <AuthGate />
          <HabitNotificationLink />
        </AuthProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  restoringText: { ...type.body },
});
