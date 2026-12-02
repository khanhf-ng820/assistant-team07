import { Slot, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider, useAuth } from '../src/auth/AuthContext';
import { DayTransactionsSheet } from '../src/components/calendar/DayTransactionsSheet';
import { PermissionPromptModal } from '../src/components/capture/PermissionPromptModal';
import { ManualEntryModal } from '../src/components/manual-entry/ManualEntryModal';
import { VoiceCaptureModal } from '../src/components/voice/VoiceCaptureModal';
import { CaptureProvider } from '../src/context/CaptureContext';
import { SignInGate } from '../src/components/SignInGate';
import { LedgerProvider } from '../src/context/LedgerContext';
import { VoiceCaptureProvider } from '../src/context/VoiceCaptureContext';
import { colors, type } from '../src/theme';

function AuthGate() {
  const { status } = useAuth();
  const router = useRouter();
  if (status === 'restoring') {
    return (
      <View style={styles.center}>
        <Text accessibilityLiveRegion="polite" style={styles.restoringText}>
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
      <VoiceCaptureProvider>
        <CaptureProvider
          onOcrGranted={() => router.push('/capture/ocr')}
          onVoiceGranted={() => router.push('/capture/voice')}
        >
          <Slot />
          <DayTransactionsSheet />
          <ManualEntryModal />
          <PermissionPromptModal />
          <VoiceCaptureModal />
        </CaptureProvider>
      </VoiceCaptureProvider>
    </LedgerProvider>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <AuthProvider>
        <AuthGate />
      </AuthProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  restoringText: { ...type.body, color: colors.muted },
});
