import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '../../src/auth/AuthContext';
import { ApiHealthCheck } from '../../src/components/ApiHealthCheck';
import { PressableScale } from '../../src/components/PressableScale';
import { MonthCalendar } from '../../src/components/calendar/MonthCalendar';
import { FeatureGrid } from '../../src/components/dashboard/FeatureGrid';
import { GreetingHeader } from '../../src/components/dashboard/GreetingHeader';
import { ItemizedStatsCard } from '../../src/components/dashboard/ItemizedStatsCard';
import { MonthlyBudgetSummaryCard } from '../../src/components/dashboard/MonthlyBudgetSummaryCard';
import { PendingCaptureBanner } from '../../src/components/ingest/PendingCaptureBanner';
import { HabitPrompt } from '../../src/habits/HabitPrompt';
import { ProactiveAlertBannerList } from '../../src/components/notifications/ProactiveAlertBannerList';
import { StreakCard } from '../../src/components/savings/StreakCard';
import { useThemeMode } from '../../src/context/ThemeContext';
import { useOptionalPlanner } from '../../src/planner/PlannerContext';
import { givenName, useOptionalSession } from '../../src/session/SessionContext';
import { type } from '../../src/theme';

function SessionStatusBar() {
  const { status, student, error, isApiConfigured, signOut: signOutOfServer } = useAuth();
  // The session remembers the sign-out, so the setup page opens at the next entry.
  const signOut = useOptionalSession()?.signOut ?? signOutOfServer;
  const { palette } = useThemeMode();
  if (status === 'local_dev') {
    return (
      <Text style={[styles.localNote, { color: palette.muted }]}>
        {isApiConfigured ? 'Dữ liệu đang được lưu trên máy chủ, không cần đăng nhập.' : 'Dữ liệu đang được lưu trên máy này.'}
      </Text>
    );
  }
  if (status === 'authenticated' && student) {
    return (
      <View style={styles.sessionContainer}>
        <View style={styles.sessionRow}>
          <Text style={[styles.userText, { color: palette.text }]}>
            {student.email ?? student.id}
          </Text>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Đăng xuất"
            onPress={() => {
              void signOut().catch(() => {
                // Auth snapshot surfaces storage clear errors below.
              });
            }}
            style={[styles.logoutButton, { borderColor: palette.border }]}
          >
            <Text style={[styles.logoutText, { color: palette.savings }]}>Đăng xuất</Text>
          </PressableScale>
        </View>
        {error ? (
          <Text
            accessibilityLiveRegion="polite"
            style={[styles.errorText, { color: palette.dangerText }]}
          >
            {error}
          </Text>
        ) : null}
      </View>
    );
  }
  return null;
}

export default function StatsScreen() {
  const router = useRouter();
  const { palette } = useThemeMode();
  const { isApiConfigured } = useAuth();
  const planner = useOptionalPlanner();
  const session = useOptionalSession();
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const hasMountedRef = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (!hasMountedRef.current) {
        hasMountedRef.current = true;
        return;
      }
      setRefreshTrigger((prev) => prev + 1);
    }, [])
  );

  return (
    <SafeAreaView edges={['top']} style={[styles.safeArea, { backgroundColor: palette.background }]}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        testID="stats-screen-scroll"
      >
        {/* Top Greeting & Recorded Balance Header (wallet opens financial onboarding) */}
        <GreetingHeader
          userName={givenName(session?.profile?.fullName)}
          onWalletPress={() => router.push('/onboarding')}
          onProfilePress={() => router.push('/profile')}
          showThemeToggle={false}
        />

        <StreakCard />
        {/* Compact Calendar */}
        <MonthCalendar
          mode="compact"
          onOpenDetailed={() => router.push('/calendar-detail')}
        />

        <MonthlyBudgetSummaryCard />
        <PendingCaptureBanner
          onPress={() => router.push('/pending-review')}
          refreshTrigger={refreshTrigger}
        />
        <HabitPrompt />
        <ProactiveAlertBannerList />

        <FeatureGrid
          onOpen={(route) => router.push(route)}
          badges={{
            '/habits': planner?.habits.filter((habit) => habit.status === 'active').length,
            '/plans': planner?.plans.filter((plan) => plan.endDate > planner.today).length,
          }}
        />

        {/* Shopee purchases and the connection check only mean something with a server. */}
        {isApiConfigured ? <ItemizedStatsCard refreshTrigger={refreshTrigger} /> : null}
        <View style={styles.healthCheckContainer}>
          {isApiConfigured ? <ApiHealthCheck /> : null}
          <SessionStatusBar />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  scrollContent: {
    paddingVertical: 12,
    gap: 10,
    paddingBottom: 32,
  },
  healthCheckContainer: {
    paddingHorizontal: 16,
    paddingTop: 4,
    gap: 10,
  },
  localNote: { ...type.caption },
  sessionContainer: { gap: 8, paddingTop: 4 },
  sessionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  userText: { ...type.caption, flexShrink: 1 },
  errorText: { ...type.caption, fontWeight: '600' },
  logoutButton: {
    minHeight: 48,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 1,
    justifyContent: 'center',
  },
  logoutText: { ...type.caption, fontWeight: '600' },
});
