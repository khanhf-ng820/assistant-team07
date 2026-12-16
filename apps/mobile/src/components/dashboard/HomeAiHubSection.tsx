import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useOptionalLedger } from '../../context/LedgerContext';
import {
  DAILY_BUDGET_LIMIT,
  INITIAL_AVAILABLE_BALANCE,
} from '../../fixtures/initialLedger';
import { todayInVietnam } from '../../savings/goal';
import { darkColors, radius, spacing, typography } from '../../theme';
import { CATEGORIES, formatVND } from '../../types/transaction';
import { PressableScale } from '../PressableScale';

export interface HomeAiHubSectionProps {
  onAskAiPress?: () => void;
  onScanReceiptPress?: () => void;
  onVoicePress?: () => void;
  onManualPress?: () => void;
  onTransportPress?: () => void;
  onSeeAllTipsPress?: () => void;
  onSeeAllTransactionsPress?: () => void;
}

export function HomeAiHubSection({
  onAskAiPress,
  onScanReceiptPress,
  onVoicePress,
  onManualPress,
  onTransportPress,
  onSeeAllTipsPress,
  onSeeAllTransactionsPress,
}: HomeAiHubSectionProps) {
  const ledger = useOptionalLedger();

  const availableBalance = ledger?.availableBalance ?? INITIAL_AVAILABLE_BALANCE;
  const isBalanceVisible = ledger?.isBalanceVisible ?? true;
  const dailyBudgetLimit = ledger?.dailyBudgetLimit ?? DAILY_BUDGET_LIMIT;
  const todayIso = todayInVietnam();
  const todaySpentVnd = ledger ? ledger.getSummaryForDate(todayIso).totalSpent : 0;
  const onboardingGoal = ledger?.onboardingProfile?.goal ?? null;
  const piggyBankVnd = onboardingGoal?.initialSavedVnd ?? 0;

  const recentTransactions = useMemo(() => {
    const source = ledger?.historyTransactions ?? ledger?.transactions ?? [];
    return [...source]
      .sort((a, b) => {
        if (a.date !== b.date) {
          return b.date.localeCompare(a.date);
        }
        return b.createdAt.localeCompare(a.createdAt);
      })
      .slice(0, 3);
  }, [ledger?.historyTransactions, ledger?.transactions]);

  const tipCopy = useMemo(() => {
    const remainingToday =
      ledger && ledger.selectedDate === todayIso
        ? ledger.remainingTodayBudget
        : dailyBudgetLimit - todaySpentVnd;

    if (remainingToday < 0) {
      return `Hôm nay bạn đã vượt hạn mức ${formatVND(Math.abs(remainingToday))}. Hãy ưu tiên các khoản thiết yếu trong phần còn lại của ngày.`;
    }
    if (onboardingGoal && onboardingGoal.targetVnd > 0) {
      const goalPct = Math.min(
        100,
        Math.round((Math.max(0, piggyBankVnd) / onboardingGoal.targetVnd) * 100)
      );
      return `Còn ${formatVND(remainingToday)} cho chi tiêu hôm nay. Giữ nhịp hiện tại giúp bạn tiến gần mục tiêu "${onboardingGoal.title}" (${goalPct}%).`;
    }
    return `Còn ${formatVND(remainingToday)} cho chi tiêu hôm nay. Hãy thiết lập mục tiêu Heo đất để AI theo dõi tiến độ tiết kiệm.`;
  }, [dailyBudgetLimit, ledger, onboardingGoal, piggyBankVnd, todayIso, todaySpentVnd]);

  const quickActions: readonly {
    key: string;
    testID: string;
    icon: string;
    label: string;
    accessibilityLabel: string;
    onPress?: () => void;
  }[] = [
    {
      key: 'ocr',
      testID: 'hub-action-ocr',
      icon: '📷',
      label: 'Quét hóa đơn',
      accessibilityLabel: 'Mở nhanh quét hóa đơn AI',
      onPress: onScanReceiptPress,
    },
    {
      key: 'voice',
      testID: 'hub-action-voice',
      icon: '🎙️',
      label: 'Ghi âm AI',
      accessibilityLabel: 'Mở nhanh ghi âm AI',
      onPress: onVoicePress,
    },
    {
      key: 'manual',
      testID: 'hub-action-manual',
      icon: '✏️',
      label: 'Nhập tay',
      accessibilityLabel: 'Mở nhanh nhập khoản chi thủ công',
      onPress: onManualPress ?? ledger?.openManualEntry,
    },
    {
      key: 'transport',
      testID: 'hub-action-transport',
      icon: '🛵',
      label: 'Xe giá rẻ',
      accessibilityLabel: 'Mở nhanh tìm xe giá rẻ',
      onPress: onTransportPress,
    },
  ];

  return (
    <View testID="home-ai-hub-section" style={styles.container}>
      <Text accessibilityRole="header" style={styles.hubHeading}>
        Trung tâm tài chính AI của bạn
      </Text>

      {/* Ask AI / Search Bar Trigger */}
      <PressableScale
        testID="hub-ask-ai-button"
        accessibilityRole="button"
        accessibilityLabel="Hỏi AI hoặc tìm"
        onPress={onAskAiPress}
        style={({ pressed }) => [styles.askAiBar, pressed && styles.pressed]}
      >
        <Text style={styles.askAiIcon}>✨</Text>
        <Text style={styles.askAiPlaceholder}>Hỏi AI hoặc tìm...</Text>
        <Text style={styles.askAiArrow}>›</Text>
      </PressableScale>

      {/* 3-Metric Strip */}
      <View style={styles.metricsRow}>
        <View style={styles.metricCard}>
          <Text style={styles.metricLabel}>Ngân sách</Text>
          <Text
            testID="hub-metric-budget"
            style={[styles.metricValue, styles.metricAccent]}
            numberOfLines={1}
          >
            {isBalanceVisible ? formatVND(availableBalance) : '•••••••• ₫'}
          </Text>
        </View>
        <View style={styles.metricCard}>
          <Text style={styles.metricLabel}>Chi hôm nay</Text>
          <Text testID="hub-metric-spent" style={styles.metricValue} numberOfLines={1}>
            {formatVND(todaySpentVnd)}
          </Text>
        </View>
        <View style={styles.metricCard}>
          <Text style={styles.metricLabel}>Heo đất</Text>
          <Text
            testID="hub-metric-piggy"
            style={[styles.metricValue, styles.metricAccent]}
            numberOfLines={1}
          >
            {formatVND(piggyBankVnd)}
          </Text>
        </View>
      </View>

      {/* 4 Quick-Action Tiles */}
      <View style={styles.actionsRow}>
        {quickActions.map((action) => (
          <PressableScale
            key={action.key}
            testID={action.testID}
            accessibilityRole="button"
            accessibilityLabel={action.accessibilityLabel}
            onPress={action.onPress}
            style={({ pressed }) => [styles.actionTile, pressed && styles.pressed]}
          >
            <View style={styles.actionIconCircle}>
              <Text style={styles.actionIcon}>{action.icon}</Text>
            </View>
            <Text style={styles.actionLabel} numberOfLines={2}>
              {action.label}
            </Text>
          </PressableScale>
        ))}
      </View>

      {/* AI Suggestion Card */}
      <View style={styles.panelCard}>
        <View style={styles.panelHeader}>
          <View style={styles.panelTitleGroup}>
            <View style={styles.tipBadge}>
              <Text style={styles.tipBadgeText}>MẸO HAY</Text>
            </View>
            <Text style={styles.panelTitle}>Gợi ý từ AI</Text>
          </View>
          <PressableScale
            testID="hub-tips-see-all"
            accessibilityRole="button"
            accessibilityLabel="Xem tất cả gợi ý từ AI"
            onPress={onSeeAllTipsPress}
            style={({ pressed }) => [styles.seeAllButton, pressed && styles.pressed]}
          >
            <Text style={styles.seeAllText}>Xem tất cả</Text>
          </PressableScale>
        </View>
        <Text style={styles.tipBody}>{tipCopy}</Text>
      </View>

      {/* Recent Transactions Preview */}
      <View style={styles.panelCard}>
        <View style={styles.panelHeader}>
          <Text style={styles.panelTitle}>Giao dịch gần đây</Text>
          <PressableScale
            testID="hub-recent-see-all"
            accessibilityRole="button"
            accessibilityLabel="Xem tất cả giao dịch gần đây"
            onPress={onSeeAllTransactionsPress}
            style={({ pressed }) => [styles.seeAllButton, pressed && styles.pressed]}
          >
            <Text style={styles.seeAllText}>Xem tất cả</Text>
          </PressableScale>
        </View>

        {recentTransactions.length === 0 ? (
          <View testID="hub-recent-empty" style={styles.emptyBox}>
            <Text style={styles.emptyText}>Chưa có giao dịch gần đây.</Text>
          </View>
        ) : (
          <View style={styles.txList}>
            {recentTransactions.map((tx) => {
              const cat = CATEGORIES[tx.categoryId] ?? CATEGORIES.other;
              const isIncome = tx.kind === 'income';
              return (
                <View
                  key={tx.id}
                  testID={`hub-recent-tx-${tx.id}`}
                  style={styles.txRow}
                >
                  <View style={styles.txIconBox}>
                    <Text style={styles.txIcon}>{cat.iconSymbol}</Text>
                  </View>
                  <View style={styles.txInfo}>
                    <Text style={styles.txTitle} numberOfLines={1}>
                      {tx.note ? `${cat.name} · ${tx.note}` : cat.name}
                    </Text>
                    <Text style={styles.txMeta}>
                      {tx.time} · {tx.date}
                    </Text>
                  </View>
                  <Text style={[styles.txAmount, isIncome && styles.txAmountIncome]}>
                    {isIncome ? '+' : '-'}
                    {formatVND(tx.amount)}
                  </Text>
                </View>
              );
            })}
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginHorizontal: 20,
    padding: spacing.lg,
    borderRadius: radius.xl,
    backgroundColor: darkColors.background,
    borderWidth: 1,
    borderColor: darkColors.border,
    gap: spacing.md,
  },
  hubHeading: {
    ...typography.subheading,
    color: darkColors.text,
    fontWeight: '700',
  },
  askAiBar: {
    minHeight: 48,
    minWidth: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.full,
    backgroundColor: darkColors.surface,
    borderWidth: 1,
    borderColor: darkColors.border,
  },
  askAiIcon: {
    fontSize: 16,
  },
  askAiPlaceholder: {
    ...typography.body,
    color: darkColors.textSecondary,
    flex: 1,
  },
  askAiArrow: {
    color: darkColors.textSecondary,
    fontSize: 18,
  },
  metricsRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  metricCard: {
    flex: 1,
    backgroundColor: darkColors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: darkColors.border,
    padding: spacing.sm,
    gap: 2,
  },
  metricLabel: {
    ...typography.caption,
    color: darkColors.textSecondary,
    fontSize: 11,
  },
  metricValue: {
    ...typography.captionBold,
    color: darkColors.text,
    fontSize: 13,
  },
  metricAccent: {
    color: darkColors.accent,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  actionTile: {
    flex: 1,
    minWidth: 48,
    minHeight: 72,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.xs,
    borderRadius: radius.md,
    backgroundColor: darkColors.surface,
    borderWidth: 1,
    borderColor: darkColors.border,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
  },
  actionIconCircle: {
    width: 34,
    height: 34,
    borderRadius: radius.full,
    backgroundColor: darkColors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionIcon: {
    fontSize: 16,
  },
  actionLabel: {
    ...typography.captionBold,
    color: darkColors.text,
    fontSize: 11,
    textAlign: 'center',
  },
  panelCard: {
    backgroundColor: darkColors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: darkColors.border,
    padding: spacing.md,
    gap: spacing.sm,
  },
  panelHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  panelTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  tipBadge: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radius.sm,
    backgroundColor: darkColors.accentSoft,
  },
  tipBadgeText: {
    ...typography.captionBold,
    color: darkColors.accent,
    fontSize: 10,
  },
  panelTitle: {
    ...typography.bodyBold,
    color: darkColors.text,
  },
  seeAllButton: {
    minWidth: 48,
    minHeight: 48,
    justifyContent: 'center',
    alignItems: 'flex-end',
  },
  seeAllText: {
    ...typography.captionBold,
    color: darkColors.accent,
  },
  tipBody: {
    ...typography.body,
    color: darkColors.textSecondary,
    fontSize: 13,
    lineHeight: 19,
  },
  txList: {
    gap: spacing.sm,
  },
  txRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  txIconBox: {
    width: 36,
    height: 36,
    borderRadius: radius.md,
    backgroundColor: darkColors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  txIcon: {
    fontSize: 16,
  },
  txInfo: {
    flex: 1,
    gap: 2,
  },
  txTitle: {
    ...typography.bodyBold,
    color: darkColors.text,
    fontSize: 13,
  },
  txMeta: {
    ...typography.caption,
    color: darkColors.textSecondary,
    fontSize: 11,
  },
  txAmount: {
    ...typography.captionBold,
    color: darkColors.dangerText,
  },
  txAmountIncome: {
    color: darkColors.accent,
  },
  emptyBox: {
    paddingVertical: spacing.md,
    alignItems: 'center',
  },
  emptyText: {
    ...typography.body,
    color: darkColors.textSecondary,
  },
  pressed: {
    opacity: 0.78,
  },
});

export default HomeAiHubSection;
