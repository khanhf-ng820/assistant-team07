import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '../../src/auth/AuthContext';
import { ApiHealthCheck } from '../../src/components/ApiHealthCheck';
import { PressableScale } from '../../src/components/PressableScale';
import { MonthCalendar } from '../../src/components/calendar/MonthCalendar';
import { GreetingHeader } from '../../src/components/dashboard/GreetingHeader';
import { ItemizedStatsCard } from '../../src/components/dashboard/ItemizedStatsCard';
import { MonthlyBudgetSummaryCard } from '../../src/components/dashboard/MonthlyBudgetSummaryCard';
import { PendingCaptureBanner } from '../../src/components/ingest/PendingCaptureBanner';
import { HabitPrompt } from '../../src/habits/HabitPrompt';
import { ProactiveAlertBannerList } from '../../src/components/notifications/ProactiveAlertBannerList';
import { useThemeMode } from '../../src/context/ThemeContext';
import { type } from '../../src/theme';

function SessionStatusBar() {
  const { status, student, error, signOut } = useAuth();
  const { palette } = useThemeMode();
  if (status === 'local_dev') {
    return (
      <Text style={[styles.localNote, { color: palette.muted }]}>
        Chế độ LAN cục bộ (chưa cấu hình Supabase)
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
          userName="Minh"
          onWalletPress={() => router.push('/onboarding')}
        />
        <PendingCaptureBanner
          onPress={() => router.push('/pending-review')}
          refreshTrigger={refreshTrigger}
        />
        <HabitPrompt />

        {/* Proactive Overspending & Evening Check-in Banners */}
        <ProactiveAlertBannerList />

        {/* Compact Calendar */}
        <MonthCalendar
          mode="compact"
          onOpenDetailed={() => router.push('/calendar-detail')}
        />

        {/* Visible Action Button for Page 17 (docs/carenta-implementation-plan §4 line 100) */}
        <View style={styles.actionContainer}>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Xem lịch chi tiết"
            onPress={() => router.push('/calendar-detail')}
            hitSlop={8}
            style={({ pressed }) => [
              styles.viewDetailButton,
              {
                backgroundColor: palette.primaryTint,
                borderColor: palette.primaryLight,
              },
              pressed && styles.pressed,
            ]}
            testID="view-detailed-calendar-button"
          >
            <Text style={[styles.viewDetailButtonText, { color: palette.primary }]}>
              Xem lịch chi tiết
            </Text>
            <Text style={[styles.viewDetailChevron, { color: palette.primary }]}>›</Text>
          </PressableScale>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Xem báo cáo và gợi ý AI"
            onPress={() => router.push('/reports')}
            hitSlop={8}
            style={({ pressed }) => [
              styles.viewReportsButton,
              {
                backgroundColor: palette.surface,
                borderColor: palette.border,
              },
              pressed && styles.pressed,
            ]}
            testID="view-reports-button"
          >
            <Text style={[styles.viewDetailButtonText, { color: palette.primary }]}>
              Xem báo cáo & gợi ý AI
            </Text>
            <Text style={[styles.viewDetailChevron, { color: palette.primary }]}>›</Text>
          </PressableScale>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Xem lịch sử giao dịch"
            onPress={() => router.push('/transactions')}
            hitSlop={8}
            style={({ pressed }) => [
              styles.viewReportsButton,
              {
                backgroundColor: palette.surface,
                borderColor: palette.border,
              },
              pressed && styles.pressed,
            ]}
            testID="view-transactions-button"
          >
            <Text style={[styles.viewDetailButtonText, { color: palette.primary }]}>
              Lịch sử giao dịch
            </Text>
            <Text style={[styles.viewDetailChevron, { color: palette.primary }]}>›</Text>
          </PressableScale>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Tìm đường tiết kiệm"
            onPress={() => router.push('/transport')}
            hitSlop={8}
            style={({ pressed }) => [
              styles.transportQuickAction,
              {
                backgroundColor: palette.surface,
                borderColor: palette.primaryLight,
              },
              pressed && styles.pressed,
            ]}
            testID="home-transport-quick-action"
          >
            <View style={styles.transportQuickActionTextGroup}>
              <Text style={[styles.transportQuickActionTitle, { color: palette.primary }]}>
                Tìm đường tiết kiệm
              </Text>
              <Text
                style={[styles.transportQuickActionSubtitle, { color: palette.textSecondary }]}
              >
                So sánh chi phí đi lại theo Safe-to-Spend
              </Text>
            </View>
            <Text style={[styles.viewDetailChevron, { color: palette.primary }]}>›</Text>
          </PressableScale>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Tự động ghi nhận đơn Shopee"
            onPress={() => router.push('/auto-capture')}
            hitSlop={8}
            style={({ pressed }) => [
              styles.viewReportsButton,
              {
                backgroundColor: palette.surface,
                borderColor: palette.border,
              },
              pressed && styles.pressed,
            ]}
            testID="auto-capture-settings-button"
          >
            <Text style={[styles.viewDetailButtonText, { color: palette.primary }]}>
              Tự động ghi nhận đơn Shopee
            </Text>
            <Text style={[styles.viewDetailChevron, { color: palette.primary }]}>›</Text>
          </PressableScale>
        </View>

        {/* Monthly Budget Summary Card */}
        <MonthlyBudgetSummaryCard />

        {/* Itemized Shopee Purchases Card ("Bạn đã mua gì?") */}
        <ItemizedStatsCard refreshTrigger={refreshTrigger} />

        {/* Baseline API Health Check & Auth Session Status */}
        <View style={styles.healthCheckContainer}>
          <ApiHealthCheck />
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
    gap: 16,
    paddingBottom: 32,
  },
  actionContainer: {
    paddingHorizontal: 20,
    gap: 10,
  },
  viewDetailButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
    height: 48,
    borderRadius: 14,
    borderWidth: 1,
    gap: 8,
  },
  viewReportsButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
    height: 48,
    borderRadius: 14,
    borderWidth: 1,
    gap: 8,
  },
  transportQuickAction: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 56,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 12,
  },
  transportQuickActionTextGroup: {
    flex: 1,
    gap: 2,
  },
  transportQuickActionTitle: {
    ...type.bodyBold,
    fontSize: 14,
    fontWeight: '700',
  },
  transportQuickActionSubtitle: {
    ...type.caption,
  },
  viewDetailButtonText: {
    ...type.bodyBold,
    fontSize: 14,
    fontWeight: '700',
  },
  viewDetailChevron: {
    fontSize: 18,
    fontWeight: '700',
    lineHeight: 20,
  },
  healthCheckContainer: {
    paddingHorizontal: 20,
    paddingTop: 8,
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
  pressed: {
    opacity: 0.75,
  },
});
