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
import { colors, type } from '../../src/theme';

function SessionStatusBar() {
  const { status, student, error, signOut } = useAuth();
  if (status === 'local_dev') {
    return (
      <Text style={styles.localNote}>
        Chế độ LAN cục bộ (chưa cấu hình Supabase)
      </Text>
    );
  }
  if (status === 'authenticated' && student) {
    return (
      <View style={styles.sessionContainer}>
        <View style={styles.sessionRow}>
          <Text style={styles.userText}>{student.email ?? student.id}</Text>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Đăng xuất"
            onPress={() => {
              void signOut().catch(() => {
                // Auth snapshot surfaces storage clear errors below.
              });
            }}
            style={styles.logoutButton}
          >
            <Text style={styles.logoutText}>Đăng xuất</Text>
          </PressableScale>
        </View>
        {error ? (
          <Text accessibilityLiveRegion="polite" style={styles.errorText}>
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
    <SafeAreaView edges={['top']} style={styles.safeArea}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        testID="stats-screen-scroll"
      >
        {/* Top Greeting & Recorded Balance Header (wallet opens financial onboarding) */}
        <GreetingHeader
          userName="Minh"
          onWalletPress={() => router.push('/onboarding')}
          onNotificationsPress={() => router.push('/notifications')}
          onProfilePress={() => router.push('/profile')}
        />
        <View style={styles.actionContainer}>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Hỏi AI hoặc tìm"
            onPress={() => router.push('/ai-chat')}
            hitSlop={8}
            style={({ pressed }) => [styles.viewReportsButton, pressed && styles.pressed]}
            testID="open-ai-chat-button"
          >
            <Text style={styles.viewDetailButtonText}>✨ Hỏi AI hoặc tìm...</Text>
            <Text style={styles.viewDetailChevron}>›</Text>
          </PressableScale>
        </View>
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
            style={({ pressed }) => [styles.viewDetailButton, pressed && styles.pressed]}
            testID="view-detailed-calendar-button"
          >
            <Text style={styles.viewDetailButtonText}>Xem lịch chi tiết</Text>
            <Text style={styles.viewDetailChevron}>›</Text>
          </PressableScale>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Xem báo cáo và gợi ý AI"
            onPress={() => router.push('/reports')}
            hitSlop={8}
            style={({ pressed }) => [styles.viewReportsButton, pressed && styles.pressed]}
            testID="view-reports-button"
          >
            <Text style={styles.viewDetailButtonText}>Xem báo cáo & gợi ý AI</Text>
            <Text style={styles.viewDetailChevron}>›</Text>
          </PressableScale>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Xem lịch sử giao dịch"
            onPress={() => router.push('/transactions')}
            hitSlop={8}
            style={({ pressed }) => [styles.viewReportsButton, pressed && styles.pressed]}
            testID="view-transactions-button"
          >
            <Text style={styles.viewDetailButtonText}>Lịch sử giao dịch</Text>
            <Text style={styles.viewDetailChevron}>›</Text>
          </PressableScale>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Tìm đường tiết kiệm"
            onPress={() => router.push('/transport')}
            hitSlop={8}
            style={({ pressed }) => [styles.transportQuickAction, pressed && styles.pressed]}
            testID="home-transport-quick-action"
          >
            <View style={styles.transportQuickActionTextGroup}>
              <Text style={styles.transportQuickActionTitle}>Tìm đường tiết kiệm</Text>
              <Text style={styles.transportQuickActionSubtitle}>
                So sánh chi phí đi lại theo Safe-to-Spend
              </Text>
            </View>
            <Text style={styles.viewDetailChevron}>›</Text>
          </PressableScale>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Tự động ghi nhận đơn Shopee"
            onPress={() => router.push('/auto-capture')}
            hitSlop={8}
            style={({ pressed }) => [styles.viewReportsButton, pressed && styles.pressed]}
            testID="auto-capture-settings-button"
          >
            <Text style={styles.viewDetailButtonText}>Tự động ghi nhận đơn Shopee</Text>
            <Text style={styles.viewDetailChevron}>›</Text>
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
    backgroundColor: colors.background,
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
    backgroundColor: colors.primaryTint,
    borderWidth: 1,
    borderColor: colors.primaryLight,
    gap: 8,
  },
  viewReportsButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 8,
  },
  transportQuickAction: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 56,
    borderRadius: 14,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.primaryLight,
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
    color: colors.primary,
    fontSize: 14,
    fontWeight: '700',
  },
  transportQuickActionSubtitle: {
    ...type.caption,
    color: colors.textSecondary,
  },
  viewDetailButtonText: {
    ...type.bodyBold,
    color: colors.primary,
    fontSize: 14,
    fontWeight: '700',
  },
  viewDetailChevron: {
    fontSize: 18,
    color: colors.primary,
    fontWeight: '700',
    lineHeight: 20,
  },
  healthCheckContainer: {
    paddingHorizontal: 20,
    paddingTop: 8,
    gap: 10,
  },
  localNote: { ...type.caption, color: colors.muted },
  sessionContainer: { gap: 8, paddingTop: 4 },
  sessionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  userText: { ...type.caption, color: colors.text, flexShrink: 1 },
  errorText: { ...type.caption, color: colors.danger, fontWeight: '600' },
  logoutButton: {
    minHeight: 48,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    justifyContent: 'center',
  },
  logoutText: { ...type.caption, color: colors.savings, fontWeight: '600' },
  pressed: {
    opacity: 0.75,
  },
});
