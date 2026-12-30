import React, { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { type AppIconName, StyledIcon } from '../AppIcon';
import { FilterChip } from '../FilterChip';
import { Header } from '../Header';
import { useOptionalCoach } from '../../coach/CoachContext';
import { useOptionalLedger } from '../../context/LedgerContext';
import { useThemeMode } from '../../context/ThemeContext';
import {
  buildCoachInboxItems,
  buildLiveInboxItems,
  buildNotificationInboxItems,
  countUnreadNotifications,
  filterNotificationItems,
  groupNotificationItems,
  type NotificationFilterTab,
  type NotificationInboxCategory,
  type NotificationInboxItem,
} from '../../notifications/notificationInbox';
import { useOptionalPlanner } from '../../planner/PlannerContext';
import { useOptionalDayClose } from '../../savings/DayCloseContext';
import { radius, spacing, type ThemePalette, typography } from '../../theme';
import { shiftIsoDate } from '../../types/transaction';
import { PressableScale } from '../PressableScale';

export interface NotificationInboxScreenProps {
  onBack?: () => void;
  onNavigate?: (route: NonNullable<NotificationInboxItem['targetRoute']>) => void;
  initialItems?: NotificationInboxItem[];
}

const FILTER_TABS: readonly { key: NotificationFilterTab; label: string }[] = [
  { key: 'all', label: 'Tất cả' },
  { key: 'unread', label: 'Chưa đọc' },
  { key: 'transaction', label: 'Giao dịch' },
  { key: 'ai', label: 'AI' },
];

function getCategoryBadges(
  palette: ThemePalette
): Record<NotificationInboxCategory, { icon: AppIconName; bg: string; tint: string }> {
  return {
    ai: { icon: 'spark', bg: palette.primarySoft, tint: palette.primary },
    alert: { icon: 'alert', bg: palette.dangerSoft, tint: palette.dangerText },
    goal: { icon: 'piggy', bg: palette.warningSoft, tint: palette.warningText },
    transaction: { icon: 'receipt', bg: palette.infoSoft, tint: palette.info },
    reminder: { icon: 'bell', bg: palette.surfaceAlt, tint: palette.text },
  };
}

export function NotificationInboxScreen({
  onBack,
  onNavigate,
  initialItems,
}: NotificationInboxScreenProps) {
  const { palette } = useThemeMode();
  const styles = useMemo(() => createStyles(palette), [palette]);
  const categoryBadges = useMemo(() => getCategoryBadges(palette), [palette]);
  const ledger = useOptionalLedger();
  const planner = useOptionalPlanner();
  const dayClose = useOptionalDayClose();
  const coachEntries = useOptionalCoach()?.document.entries;

  const seededItems = useMemo(() => {
    if (initialItems) {
      return initialItems;
    }
    if (ledger && planner) {
      const tomorrow = shiftIsoDate(planner.today, 1);
      const goal = ledger.activeGoal;
      const live = buildLiveInboxItems({
        today: planner.today,
        isBudgetAvailable: ledger.isBudgetAvailable,
        remainingBalance: ledger.remainingBalance,
        savings: {
          waiting: dayClose?.pending ?? [],
          savedYesterdayVnd: (ledger.savingsMovements ?? [])
            .filter(({ kind, date }) => kind === 'deposit' && date === shiftIsoDate(planner.today, -1))
            .reduce((sum, { amount }) => sum + amount, 0),
        },
        dailyLimitVnd: ledger.dailyBudgetLimit,
        transactions: ledger.transactions,
        goal: goal && { title: goal.title, targetVnd: goal.target_amount, savedVnd: goal.allocated_amount },
        suggestions: planner.suggestions,
        upcoming: planner.occurrences(tomorrow, tomorrow),
      });
      return [...buildCoachInboxItems(coachEntries ?? [], planner.today, new Date()), ...live];
    }
    return buildNotificationInboxItems({
      availableBalance: ledger?.availableBalance ?? 4_500_000,
      todaySpentVnd: ledger ? ledger.getSummaryForDate(ledger.selectedDate).totalSpent : 45_000,
      transactions: ledger?.transactions ?? [],
    });
  }, [coachEntries, dayClose?.pending, initialItems, ledger, planner]);

  const [readIds, setReadIds] = useState<ReadonlySet<string>>(() => new Set());
  const [selectedFilter, setSelectedFilter] = useState<NotificationFilterTab>('all');

  const itemsWithReadState = useMemo(
    () =>
      seededItems.map((item) => ({
        ...item,
        isUnread: item.isUnread && !readIds.has(item.id),
      })),
    [seededItems, readIds]
  );

  const unreadCount = useMemo(
    () => countUnreadNotifications(itemsWithReadState),
    [itemsWithReadState]
  );

  const filteredItems = useMemo(
    () => filterNotificationItems(itemsWithReadState, selectedFilter),
    [itemsWithReadState, selectedFilter]
  );

  const sections = useMemo(() => groupNotificationItems(filteredItems), [filteredItems]);

  const handleMarkAllRead = () => {
    setReadIds(new Set(seededItems.map((item) => item.id)));
  };

  const handlePressItem = (item: NotificationInboxItem) => {
    setReadIds((prev) => {
      const next = new Set(prev);
      next.add(item.id);
      return next;
    });
    if (item.targetRoute) {
      onNavigate?.(item.targetRoute);
    }
  };

  return (
    <SafeAreaView testID="notifications-screen" edges={['top', 'bottom']} style={styles.safeArea}>
      {/* Top Bar */}
      <Header
        title="Thông báo"
        onBack={onBack}
        backTestID="notifications-back-button"
        rightAction={
          <PressableScale
            testID="notifications-mark-all-read"
            accessibilityRole="button"
            accessibilityLabel="Đánh dấu tất cả thông báo đã đọc"
            accessibilityState={{ disabled: unreadCount === 0 }}
            disabled={unreadCount === 0}
            onPress={handleMarkAllRead}
            style={[styles.markReadButton, unreadCount === 0 && styles.markReadDisabled]}
          >
            <Text style={[styles.markReadText, unreadCount === 0 && styles.markReadTextDisabled]}>Đã đọc</Text>
          </PressableScale>
        }
      />

      {/* Filter Tabs */}
      <View accessibilityRole="tablist" style={styles.filterBar}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterScrollContent}
        >
          {FILTER_TABS.map((tab) => (
            <FilterChip
              key={tab.key}
              testID={`notifications-filter-${tab.key}`}
              role="tab"
              label={tab.key === 'unread' && unreadCount > 0 ? `${tab.label} (${unreadCount})` : tab.label}
              accessibilityLabel={tab.key === 'unread' ? `Chưa đọc (${unreadCount})` : tab.label}
              selected={selectedFilter === tab.key}
              onPress={() => setSelectedFilter(tab.key)}
            />
          ))}
        </ScrollView>
      </View>

      {/* Inbox List */}
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {sections.length === 0 ? (
          <View testID="notifications-empty-state" style={styles.emptyCard}>
            <StyledIcon name="bell" style={styles.emptyIcon} />
            <Text style={styles.emptyTitle}>Không có thông báo phù hợp</Text>
            <Text style={styles.emptyBody}>
              Mọi nhắc nhở và cập nhật chi tiêu trong mục này đều đã được xử lý.
            </Text>
          </View>
        ) : (
          sections.map((section) => (
            <View key={section.key} style={styles.sectionBlock}>
              <Text style={styles.sectionHeader}>{section.label}</Text>
              <View style={styles.sectionList}>
                {section.items.map((item) => {
                  const badge = categoryBadges[item.category];
                  return (
                    <PressableScale
                      key={item.id}
                      testID={`notification-item-${item.id}`}
                      accessibilityRole="button"
                      accessibilityLabel={`${item.title}${item.timestampLabel ? `, ${item.timestampLabel}` : ''}. ${item.body}${item.isUnread ? '. Chưa đọc' : ''}`}
                      onPress={() => handlePressItem(item)}
                      style={({ pressed }) => [
                        styles.itemCard,
                        item.isUnread && styles.itemCardUnread,
                        pressed && styles.pressed,
                      ]}
                    >
                      <View
                        testID={`notification-badge-${item.id}`}
                        style={[styles.badgeCircle, { backgroundColor: badge.bg }]}
                      >
                        <StyledIcon name={badge.icon} style={[styles.badgeIcon, { color: badge.tint }]} />
                      </View>

                      <View style={styles.itemContent}>
                        <View style={styles.itemTitleRow}>
                          <Text style={styles.itemTitle} numberOfLines={2}>
                            {item.title}
                          </Text>
                          <View style={styles.itemMetaRight}>
                            <Text style={styles.itemTime}>{item.timestampLabel}</Text>
                            {item.isUnread ? (
                              <View
                                testID={`notification-unread-dot-${item.id}`}
                                style={styles.unreadDot}
                              />
                            ) : null}
                          </View>
                        </View>
                        <Text style={styles.itemBody} numberOfLines={2}>
                          {item.body}
                        </Text>
                      </View>
                    </PressableScale>
                  );
                })}
              </View>
            </View>
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles(palette: ThemePalette) {
  return StyleSheet.create({
    safeArea: {
      flex: 1,
      backgroundColor: palette.background,
    },
    markReadButton: {
      minWidth: 48,
      minHeight: 48,
      paddingHorizontal: spacing.sm,
      justifyContent: 'center',
      alignItems: 'flex-end',
    },
    markReadDisabled: {
      opacity: 0.5,
    },
    markReadText: {
      ...typography.captionBold,
      color: palette.primary,
    },
    markReadTextDisabled: {
      color: palette.textSecondary,
    },
    filterBar: {
      paddingVertical: spacing.md,
      borderBottomWidth: 1,
      borderBottomColor: palette.border,
    },
    filterScrollContent: {
      paddingHorizontal: spacing.lg,
      gap: spacing.sm,
    },
    scrollContent: {
      padding: spacing.lg,
      gap: spacing.xl,
      paddingBottom: spacing.xxl,
    },
    sectionBlock: {
      gap: spacing.sm,
    },
    sectionHeader: {
      ...typography.captionBold,
      color: palette.textSecondary,
      letterSpacing: 0.8,
    },
    sectionList: {
      gap: spacing.sm,
    },
    itemCard: {
      minHeight: 64,
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: spacing.md,
      padding: spacing.md,
      borderRadius: radius.lg,
      backgroundColor: palette.surface,
      borderWidth: 1,
      borderColor: palette.border,
    },
    itemCardUnread: {
      borderColor: palette.primary,
    },
    badgeCircle: {
      width: 42,
      height: 42,
      borderRadius: radius.full,
      alignItems: 'center',
      justifyContent: 'center',
    },
    badgeIcon: {
      fontSize: 18,
    },
    itemContent: {
      flex: 1,
      gap: spacing.xs,
    },
    itemTitleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spacing.sm,
    },
    itemTitle: {
      ...typography.subheading,
      color: palette.text,
      fontSize: 15,
      flex: 1,
    },
    itemMetaRight: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
    },
    itemTime: {
      ...typography.caption,
      color: palette.textSecondary,
    },
    unreadDot: {
      width: 8,
      height: 8,
      borderRadius: radius.full,
      backgroundColor: palette.primary,
    },
    itemBody: {
      ...typography.body,
      color: palette.textSecondary,
      fontSize: 13,
      lineHeight: 19,
    },
    emptyCard: {
      backgroundColor: palette.surface,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: palette.border,
      padding: spacing.xl,
      alignItems: 'center',
      gap: spacing.sm,
    },
    emptyIcon: {
      color: palette.muted,
      fontSize: 32,
    },
    emptyTitle: {
      ...typography.subheading,
      color: palette.text,
    },
    emptyBody: {
      ...typography.body,
      color: palette.textSecondary,
      textAlign: 'center',
    },
    pressed: {
      opacity: 0.75,
    },
  });
}

export default NotificationInboxScreen;
