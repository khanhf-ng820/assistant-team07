import { Stack, useRouter } from 'expo-router';
import { NavigationBar } from 'expo-navigation-bar';
import { StatusBar } from 'expo-status-bar';
import React from 'react';
import { Appearance, StyleSheet, Text, View } from 'react-native';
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
import { AssistantBubble } from '../src/components/assistant/AssistantBubble';
import { VoiceCaptureModal } from '../src/components/voice/VoiceCaptureModal';
import { CoachProvider } from '../src/coach/CoachContext';
import { CaptureProvider } from '../src/context/CaptureContext';
import { SignInGate } from '../src/components/SignInGate';
import { LedgerProvider, useLedger } from '../src/context/LedgerContext';
import { HabitNotificationLink } from '../src/habits/HabitNotificationLink';
import { NotificationProvider } from '../src/context/NotificationContext';
import { TransportProvider } from '../src/context/TransportContext';
import { useVoiceCapture, VoiceCaptureProvider } from '../src/context/VoiceCaptureContext';
import { Button } from '../src/components/Button';
import { WelcomeSetupScreen } from '../src/components/session/WelcomeSetupScreen';
import { DaySavingsSheet } from '../src/components/savings/DaySavingsSheet';
import { isFixedItem } from '../src/planner/fixedItems';
import { PlannerProvider } from '../src/planner/PlannerContext';
import { DayCloseProvider } from '../src/savings/DayCloseContext';
import { type SessionLoadState, SessionProvider, useOptionalSession } from '../src/session/SessionContext';
import { type } from '../src/theme';

function RootOverlays() {
  const router = useRouter();
  const { toastMessage, dismissToast } = useLedger();
  const storageError = useOptionalSession()?.storageError ?? null;
  const [dismissedError, setDismissedError] = React.useState(0);

  return (
    <>
      <DayTransactionsSheet />
      <ManualEntryModal />
      <AiConfirmationModal onNavigateToStats={() => router.replace('/stats')} />
      <Toast
        testID="storage-error-toast"
        visible={storageError !== null && storageError.id !== dismissedError}
        message={storageError?.message ?? ''}
        type="error"
        duration={8000}
        onDismiss={() => setDismissedError(storageError?.id ?? 0)}
      />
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

function ThemedSystemBars() {
  const { palette } = useThemeMode();
  // Native dialogs, keyboards and date pickers follow the theme chosen in the app.
  React.useEffect(() => {
    Appearance.setColorScheme(palette.mode);
  }, [palette.mode]);
  return (
    <>
      <StatusBar style={palette.statusBarStyle} />
      <NavigationBar style={palette.mode} />
    </>
  );
}

function StatusScreen({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { palette } = useThemeMode();
  return (
    <View style={[styles.center, { backgroundColor: palette.background }]}>
      <Text accessibilityLiveRegion="polite" style={[styles.restoringText, { color: palette.muted }]}>
        {message}
      </Text>
      {onRetry ? <Button title="Thử lại" onPress={onRetry} /> : null}
    </View>
  );
}

function renderSessionFallback(state: SessionLoadState) {
  return state.status === 'error' ? (
    <StatusScreen message={state.message} onRetry={state.retry} />
  ) : (
    <StatusScreen message="Đang mở sổ chi tiêu…" />
  );
}

/** Connects the ledger to the signed-in account and shows the setup page until it is completed. */
function AccountApp() {
  const session = useOptionalSession()!;
  return (
    <LedgerProvider
      initialTransactions={[]}
      initialSnapshot={session.initialLedger}
      onSnapshotChange={session.saveLedger}
      dailySpendTargetVnd={session.dailySpendTargetVnd}
      dayLimits={session.dayLimits}
      pastLimits={session.dayClose.limits}
      plans={session.initialPlanner.plans}
      hasFixedItems={session.initialPlanner.hasFixedItems}
    >
      {session.needsSetup ? (
        <WelcomeSetupScreen
          profile={session.profile}
          onComplete={session.completeSetup}
          onSaveFixedItems={(items) =>
            session.savePlanner({
              ...session.initialPlanner, hasFixedItems: true,
              plans: [...session.initialPlanner.plans.filter((plan) => !isFixedItem(plan)), ...items],
            })
          }
        />
      ) : (
        <SignedInApp />
      )}
    </LedgerProvider>
  );
}

/** Voice records in a sheet over the current screen; the receipt camera has a screen of its own. */
function CaptureHandoff({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { openVoiceCapture } = useVoiceCapture();
  return (
    <CaptureProvider onOcrGranted={() => router.push('/capture/ocr')} onVoiceGranted={openVoiceCapture}>
      {children}
    </CaptureProvider>
  );
}

function SignedInApp() {
  const { palette } = useThemeMode();
  const scope = useOptionalSession()?.scope ?? 'local';
  return (
    <PlannerProvider>
      <DayCloseProvider>
        <NotificationProvider>
          <CoachProvider scope={scope}>
            <VoiceCaptureProvider>
              <CaptureHandoff>
                <TransportProvider>
                  <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: palette.background } }}>
                    <Stack.Screen
                      name="ai-chat"
                      options={{ presentation: 'transparentModal', animation: 'slide_from_bottom', contentStyle: { backgroundColor: 'transparent' } }}
                    />
                  </Stack>
                  <AssistantBubble />
                  <RootOverlays />
                  <PermissionPromptModal />
                  <BudgetRecoveryModal />
                  <NotificationSettingsModal />
                  <VoiceCaptureModal />
                  <DaySavingsSheet />
                </TransportProvider>
              </CaptureHandoff>
            </VoiceCaptureProvider>
          </CoachProvider>
        </NotificationProvider>
      </DayCloseProvider>
    </PlannerProvider>
  );
}

function AuthGate() {
  const { status } = useAuth();
  if (status === 'restoring') {
    return <StatusScreen message="Đang khôi phục phiên đăng nhập…" />;
  }
  if (status === 'signed_out') {
    return <SignInGate />;
  }
  return (
    <SessionProvider fallback={renderSessionFallback}>
      <AccountApp />
    </SessionProvider>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ThemeProvider initialMode="dark">
        <ThemedSystemBars />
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
    gap: 16,
  },
  restoringText: { ...type.body },
});
