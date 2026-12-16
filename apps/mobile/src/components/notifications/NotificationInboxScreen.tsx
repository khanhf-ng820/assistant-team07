import React, { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useOptionalLedger } from '../../context/LedgerContext';
import {
  buildNotificationInboxItems,
  countUnreadNotifications,
  filterNotificationItems,
  groupNotificationItems,
  type NotificationFilterTab,
  type NotificationInboxCategory,
  type NotificationInboxItem,
} from '../../notifications/notificationInbox';
import { darkColors, radius, spacing, typography } from '../../theme';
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

const CATEGORY_BADGES: Record<
  NotificationInboxCategory,
  { icon: string; bg: string; tint: string }
> = {
  ai: { icon: '✨', bg: darkColors.accentSoft, tint: darkColors.accent },
  alert: { icon: '⚠️', bg: darkColors.dangerSoft, tint: darkColors.dangerText },
  goal: { icon: '🐷', bg: darkColors.amberSoft, tint: darkColors.amber },
  transaction: { icon: '🧾', bg: darkColors.infoSoft, tint: darkColors.info },
  reminder: { icon: '🔔', bg: darkColors.surfaceElevated, tint: darkColors.text },
};

export function NotificationInboxScreen({
  onBack,
  onNavigate,
  initialItems,
}: NotificationInboxScreenProps) {
  const ledger = useOptionalLedger();

  const seededItems = useMemo(() => {
    if (initialItems) {
      return initialItems;
    }
    return buildNotificationInboxItems({
      availableBalance: ledger?.availableBalance ?? 4_500_000,
      todaySpentVnd: ledger ? ledger.getSummaryForDate(ledger.selectedDate).totalSpent : 45_000,
      transactions: ledger?.transactions ?? [],
    });
  }, [initialItems, ledger]);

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
    <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
      {/* Top Bar */}
      <View style={styles.header}>
        <PressableScale
          testID="notifications-back-button"
          accessibilityRole="button"
          accessibilityLabel="Quay lại"
          onPress={onBack}
          hitSlop={8}
          style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}
        >
          <Text style={styles.backIcon}>←</Text>
        </PressableScale>

        <Text accessibilityRole="header" style={styles.headerTitle}>
          Thông báo
        </Text>

        <PressableScale
          testID="notifications-mark-all-read"
          accessibilityRole="button"
          accessibilityLabel="Đánh dấu tất cả thông báo đã đọc"
          accessibilityState={{ disabled: unreadCount === 0 }}
          disabled={unreadCount === 0}
          onPress={handleMarkAllRead}
          hitSlop={8}
          style={({ pressed }) => [
            styles.markReadButton,
            unreadCount === 0 && styles.markReadDisabled,
            pressed && styles.pressed,
          ]}
        >
          <Text
            style={[
              styles.markReadText,
              unreadCount === 0 && styles.markReadTextDisabled,
            ]}
          >
            Đánh dấu đã đọc
          </Text>
        </PressableScale>
      </View>

      {/* Filter Tabs */}
      <View accessibilityRole="tablist" style={styles.filterBar}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterScrollContent}
        >
          {FILTER_TABS.map((tab) => {
            const isSelected = selectedFilter === tab.key;
            return (
              <PressableScale
                key={tab.key}
                testID={`notifications-filter-${tab.key}`}
                accessibilityRole="tab"
                accessibilityState={{ selected: isSelected }}
                accessibilityLabel={
                  tab.key === 'unread' ? `Chưa đọc (${unreadCount})` : tab.label
                }
                onPress={() => setSelectedFilter(tab.key)}
                style={[styles.filterPill, isSelected && styles.filterPillActive]}
              >
                <Text
                  style={[
                    styles.filterPillText,
                    isSelected && styles.filterPillTextActive,
                  ]}
                >
                  {tab.key === 'unread' && unreadCount > 0
                    ? `${tab.label} (${unreadCount})`
                    : tab.label}
                </Text>
              </PressableScale>
            );
          })}
        </ScrollView>
      </View>

      {/* Inbox List */}
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {sections.length === 0 ? (
          <View testID="notifications-empty-state" style={styles.emptyCard}>
            <Text style={styles.emptyIcon}>📭</Text>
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
                  const badge = CATEGORY_BADGES[item.category];
                  return (
                    <PressableScale
                      key={item.id}
                      testID={`notification-item-${item.id}`}
                      accessibilityRole="button"
                      accessibilityLabel={`${item.title}, ${item.timestampLabel}. ${item.body}${item.isUnread ? '. Chưa đọc' : ''}`}
                      onPress={() => handlePressItem(item)}
                      style={({ pressed }) => [
                        styles.itemCard,
                        item.isUnread && styles.itemCardUnread,
                        pressed && styles.pressed,
                      ]}
                    >
                      <View style={[styles.badgeCircle, { backgroundColor: badge.bg }]}>
                        <Text style={[styles.badgeIcon, { color: badge.tint }]}>
                          {badge.icon}
                        </Text>
                      </View>

                      <View style={styles.itemContent}>
                        <View style={styles.itemTitleRow}>
                          <Text style={styles.itemTitle} numberOfLines={1}>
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

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: darkColors.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: darkColors.border,
  },
  backButton: {
    minWidth: 48,
    minHeight: 48,
    borderRadius: radius.full,
    backgroundColor: darkColors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backIcon: {
    color: darkColors.text,
    fontSize: 20,
    fontWeight: '700',
  },
  headerTitle: {
    ...typography.heading,
    color: darkColors.text,
    fontWeight: '700',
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
    color: darkColors.accent,
  },
  markReadTextDisabled: {
    color: darkColors.textSecondary,
  },
  filterBar: {
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: darkColors.border,
  },
  filterScrollContent: {
    paddingHorizontal: spacing.lg,
    gap: spacing.sm,
  },
  filterPill: {
    minWidth: 48,
    minHeight: 48,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.full,
    backgroundColor: darkColors.surface,
    borderWidth: 1,
    borderColor: darkColors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterPillActive: {
    backgroundColor: darkColors.accent,
    borderColor: darkColors.accent,
  },
  filterPillText: {
    ...typography.bodyBold,
    color: darkColors.textSecondary,
  },
  filterPillTextActive: {
    color: darkColors.onAccent,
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
    color: darkColors.textSecondary,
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
    backgroundColor: darkColors.surface,
    borderWidth: 1,
    borderColor: darkColors.border,
  },
  itemCardUnread: {
    borderColor: darkColors.accent,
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
    color: darkColors.text,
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
    color: darkColors.textSecondary,
  },
  unreadDot: {
    width: 8,
    height: 8,
    borderRadius: radius.full,
    backgroundColor: darkColors.accent,
  },
  itemBody: {
    ...typography.body,
    color: darkColors.textSecondary,
    fontSize: 13,
    lineHeight: 19,
  },
  emptyCard: {
    backgroundColor: darkColors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: darkColors.border,
    padding: spacing.xl,
    alignItems: 'center',
    gap: spacing.sm,
  },
  emptyIcon: {
    fontSize: 32,
  },
  emptyTitle: {
    ...typography.subheading,
    color: darkColors.text,
  },
  emptyBody: {
    ...typography.body,
    color: darkColors.textSecondary,
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.75,
  },
});

export default NotificationInboxScreen;
