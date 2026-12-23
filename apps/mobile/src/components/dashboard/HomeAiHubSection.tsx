import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useOptionalLedger } from '../../context/LedgerContext';
import { useThemeMode } from '../../context/ThemeContext';
import {
  DAILY_BUDGET_LIMIT,
} from '../../fixtures/initialLedger';
import { useOptionalPlanner } from '../../planner/PlannerContext';
import { progressPercent, todayInVietnam } from '../../savings/goal';
import { radius, spacing, typography, type ThemePalette } from '../../theme';
import { CATEGORIES, formatShortDate, formatVND, isIncomeTransaction } from '../../types/transaction';
import { AppIcon, CATEGORY_ICONS, type AppIconName } from '../AppIcon';
import { SolutionPanel } from '../solutions/SolutionPanel';
import { HabitSuggestionList } from '../planner/HabitSuggestionList';
import { PlanPostingNotice } from '../planner/PlanPostingNotice';
import { DayCloseNotice } from '../savings/DayCloseNotice';
import { useOptionalDayClose } from '../../savings/DayCloseContext';
import { PressableScale } from '../PressableScale';

export interface HomeAiHubSectionProps {
  /** Opens the assistant with a request for a plan. */
  onAskPlanPress?: () => void;
  onAskAiPress?: () => void;
  onScanReceiptPress?: () => void;
  onVoicePress?: () => void;
  onManualPress?: () => void;
  onTransportPress?: () => void;
  onSeeAllTipsPress?: () => void;
  onSeeAllTransactionsPress?: () => void;
  onNotificationsPress?: () => void;
  onProfilePress?: () => void;
  onWalletPress?: () => void;
}

export function HomeAiHubSection({
  onAskAiPress,
  onAskPlanPress,
  onScanReceiptPress,
  onVoicePress,
  onManualPress,
  onTransportPress,
  onSeeAllTipsPress,
  onSeeAllTransactionsPress,
  onNotificationsPress,
  onProfilePress,
  onWalletPress,
}: HomeAiHubSectionProps) {
  const ledger = useOptionalLedger();
  const planner = useOptionalPlanner();
  const { palette } = useThemeMode();
  const styles = useMemo(() => makeStyles(palette), [palette]);

  const isBalanceVisible = ledger?.isBalanceVisible ?? true;
  const dailyBudgetLimit = ledger?.dailyBudgetLimit ?? DAILY_BUDGET_LIMIT;
  const todayIso = todayInVietnam();
  const todaySpentVnd = ledger ? ledger.getSummaryForDate(todayIso).totalSpent : 0;
  const remainingToday = dailyBudgetLimit - todaySpentVnd;
  const dailySpendable = Math.max(0, Math.min(remainingToday, ledger?.safeToSpend ?? remainingToday));
  const isBudgetAvailable = ledger?.isBudgetAvailable ?? true;
  const activeGoal = ledger?.activeGoal ?? null;
  const dayClose = useOptionalDayClose();
  /** Everything the jar protects: savings and the bills still to be paid. */
  const piggyBankVnd = ledger?.protectedFunds ?? 0;
  const savedVnd = activeGoal?.allocated_amount ?? 0;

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
    if (!isBudgetAvailable) return 'Đang chờ dữ liệu ngân sách.';
    if (remainingToday < 0) {
      return `Hôm nay bạn đã vượt hạn mức ${formatVND(Math.abs(remainingToday))}. Hãy ưu tiên các khoản thiết yếu trong phần còn lại của ngày.`;
    }
    if (activeGoal && activeGoal.target_amount > 0) {
      const goalPct = progressPercent(activeGoal.target_amount, savedVnd);
      if (goalPct >= 100) {
        return `Bạn đã để dành đủ cho mục tiêu "${activeGoal.title}". Hôm nay còn ${formatVND(dailySpendable)} để chi. Đặt mục tiêu mới để tiếp tục nhé.`;
      }
      return `Còn ${formatVND(dailySpendable)} cho chi tiêu hôm nay. Giữ nhịp hiện tại giúp bạn tiến gần mục tiêu "${activeGoal.title}" (${goalPct}%).`;
    }
    return `Còn ${formatVND(dailySpendable)} cho chi tiêu hôm nay. Hãy thiết lập mục tiêu Heo đất để AI theo dõi tiến độ tiết kiệm.`;
  }, [activeGoal, dailySpendable, isBudgetAvailable, remainingToday, savedVnd]);

  const quickActions: readonly {
    key: string;
    testID: string;
    icon: AppIconName;
    label: string;
    accessibilityLabel: string;
    onPress?: () => void;
  }[] = [
    {
      key: 'ocr',
      testID: 'hub-action-ocr',
      icon: 'scan',
      label: 'Quét hóa đơn',
      accessibilityLabel: 'Mở nhanh quét hóa đơn AI',
      onPress: onScanReceiptPress,
    },
    {
      key: 'voice',
      testID: 'hub-action-voice',
      icon: 'mic',
      label: 'Ghi âm AI',
      accessibilityLabel: 'Mở nhanh ghi âm AI',
      onPress: onVoicePress,
    },
    {
      key: 'manual',
      testID: 'hub-action-manual',
      icon: 'edit',
      label: 'Nhập tay',
      accessibilityLabel: 'Mở nhanh nhập khoản chi thủ công',
      onPress: onManualPress ?? ledger?.openManualEntry,
    },
    {
      key: 'transport',
      testID: 'hub-action-transport',
      icon: 'bike',
      label: 'Xe giá rẻ',
      accessibilityLabel: 'Mở nhanh tìm xe giá rẻ',
      onPress: onTransportPress,
    },
  ];

  const progress = activeGoal && activeGoal.target_amount > 0
    ? progressPercent(activeGoal.target_amount, savedVnd)
    : null;

  return (
    <View testID="home-ai-hub-section" style={styles.container}>
      <LinearGradient
        colors={palette.heroGradient}
        locations={[0, 0.52, 1]}
        style={styles.heroGradient}
      />
      <View style={styles.topRow}>
        <PressableScale
          testID="hub-ask-ai-button"
          accessibilityRole="button"
          accessibilityLabel="Hỏi AI hoặc tìm"
          onPress={onAskAiPress}
          style={styles.askAiBar}
        >
          <AppIcon name="search" color={palette.primary} size={18} />
          <Text style={styles.askAiPlaceholder}>Hỏi AI hoặc tìm...</Text>
        </PressableScale>
        {onNotificationsPress ? (
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Thông báo"
            testID="menu-notifications-button"
            onPress={onNotificationsPress}
            style={styles.headerButton}
          >
            <AppIcon name="bell" color={palette.text} size={20} />
          </PressableScale>
        ) : null}
        {onProfilePress ? (
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Thông tin cá nhân"
            testID="menu-profile-button"
            onPress={onProfilePress}
            style={styles.headerButton}
          >
            <AppIcon name="user" color={palette.primary} size={20} />
          </PressableScale>
        ) : null}
      </View>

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
            <View style={styles.actionIconBox}>
              <AppIcon name={action.icon} color={palette.primary} size={24} />
            </View>
            <Text style={styles.actionLabel} numberOfLines={2}>{action.label}</Text>
          </PressableScale>
        ))}
      </View>

      <View style={styles.balanceCard}>
        <View style={styles.metricsRow}>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={isBalanceVisible ? 'Ẩn số dư ngân sách' : 'Hiện số dư ngân sách'}
            onPress={ledger?.toggleBalanceVisibility}
            style={styles.balanceEye}
          >
            <AppIcon name={isBalanceVisible ? 'eye' : 'eyeOff'} color={palette.muted} size={20} />
          </PressableScale>
          <View style={styles.metricCard}>
            <Text style={styles.metricLabel}>Ngân sách trong ngày</Text>
            <Text testID="hub-metric-budget" style={styles.metricValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
              {isBalanceVisible ? (isBudgetAvailable ? formatVND(dailySpendable) : '—') : '•••••••• ₫'}
            </Text>
          </View>
          <View style={[styles.metricCard, styles.metricDivider]}>
            <Text style={styles.metricLabel}>Chi hôm nay</Text>
            <Text testID="hub-metric-spent" style={styles.metricValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
              {formatVND(todaySpentVnd)}
            </Text>
          </View>
          <View style={[styles.metricCard, styles.metricDivider]}>
            <Text style={styles.metricLabel}>Heo đất</Text>
            <Text testID="hub-metric-piggy" style={[styles.metricValue, styles.metricAccent]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
              {isBudgetAvailable ? formatVND(piggyBankVnd) : '—'}
            </Text>
          </View>
        </View>
        <PressableScale
          onPress={onWalletPress ?? onAskAiPress}
          accessibilityRole="button"
          accessibilityLabel="Trung tâm tài chính AI của bạn"
          style={styles.hubLink}
        >
          <AppIcon name="wallet" color={palette.primary} size={19} />
          <Text accessibilityRole="header" style={styles.hubHeading}>Trung tâm tài chính AI của bạn</Text>
          <AppIcon name="chevronRight" color={palette.primary} size={17} />
        </PressableScale>
      </View>

      <View style={styles.section}>
        <View style={styles.panelHeader}>
          <Text accessibilityRole="header" style={styles.panelTitle}>Gợi ý từ AI</Text>
          <PressableScale
            testID="hub-tips-see-all"
            accessibilityRole="button"
            accessibilityLabel="Xem tất cả gợi ý từ AI"
            onPress={onSeeAllTipsPress}
            style={styles.seeAllButton}
          >
            <Text style={styles.seeAllText}>Xem tất cả</Text>
            <AppIcon name="chevronRight" color={palette.muted} size={13} />
          </PressableScale>
        </View>
        <DayCloseNotice dayClose={dayClose} />
        {planner ? <PlanPostingNotice planner={planner} /> : null}
        {planner && planner.suggestions.length > 0 ? (
          <View style={styles.suggestions} testID="hub-habit-suggestions">
            <HabitSuggestionList planner={planner} onMessage={ledger?.showSuccessToast ?? (() => {})} />
          </View>
        ) : null}
        {planner ? <SolutionPanel limit={2} onAskPlan={onAskPlanPress} /> : null}
        {planner ? null : <View style={styles.panelCard}>
          <View style={styles.tipRow}>
            <View style={styles.tipIconBox}>
              <AppIcon name="target" color={palette.primary} size={25} />
            </View>
            <View style={styles.tipDetails}>
              <View style={styles.tipBadge}><Text style={styles.tipBadgeText}>MẸO HAY</Text></View>
              <Text style={styles.tipBody}>{tipCopy}</Text>
            </View>
          </View>
          {progress !== null ? (
            <View style={styles.tipProgressBlock}>
              <View style={styles.tipTrack}><View style={[styles.tipFill, { width: `${progress}%` }]} /></View>
              <Text style={styles.tipProgress}>{progress}% mục tiêu</Text>
            </View>
          ) : null}
        </View>}
      </View>

      <View style={styles.section}>
        <View style={styles.panelHeader}>
          <Text accessibilityRole="header" style={styles.panelTitle}>Giao dịch gần đây</Text>
          <PressableScale
            testID="hub-recent-see-all"
            accessibilityRole="button"
            accessibilityLabel="Xem tất cả giao dịch gần đây"
            onPress={onSeeAllTransactionsPress}
            style={styles.seeAllButton}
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
              const isIncome = isIncomeTransaction(tx);
              const icon: AppIconName = isIncome
                ? 'wallet'
                : (CATEGORY_ICONS[tx.categoryId] ?? 'receipt');
              return (
                <View key={tx.id} testID={`hub-recent-tx-${tx.id}`} style={styles.txRow}>
                  <View style={styles.txIconBox}>
                    <AppIcon name={icon} color={palette.muted} size={20} />
                  </View>
                  <View style={styles.txInfo}>
                    <Text style={styles.txTitle} numberOfLines={1}>{tx.note || cat.name}</Text>
                    <Text style={styles.txMeta}>{tx.time} · {formatShortDate(tx.date)}</Text>
                  </View>
                  <Text style={[styles.txAmount, isIncome && styles.txAmountIncome]}>
                    {isIncome ? '+' : '−'}{formatVND(tx.amount)}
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

function makeStyles(palette: ThemePalette) {
  return StyleSheet.create({
    container: { paddingHorizontal: 16, paddingTop: 12, gap: 14 },
    heroGradient: { position: 'absolute', top: 0, left: 0, right: 0, height: 340 },
    topRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    askAiBar: {
      flex: 1, minHeight: 48, minWidth: 48, flexDirection: 'row', alignItems: 'center', gap: 8,
      paddingHorizontal: 16, borderRadius: radius.full,
      backgroundColor: palette.heroSearchBg,
      borderWidth: 1, borderColor: palette.heroSearchBorder,
    },
    askAiPlaceholder: { ...typography.caption, color: palette.muted, flex: 1 },
    headerButton: {
      width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center',
      backgroundColor: palette.heroButtonBg,
      borderWidth: 1, borderColor: palette.heroButtonBorder,
    },
    actionsRow: { flexDirection: 'row', gap: 8, marginTop: 4, marginBottom: 16 },
    actionTile: { flex: 1, minWidth: 48, minHeight: 82, alignItems: 'center', gap: 7 },
    actionIconBox: {
      width: 52, height: 52, borderRadius: 15, borderWidth: 1,
      borderColor: palette.heroActionBorder,
      backgroundColor: palette.heroActionBg,
      alignItems: 'center', justifyContent: 'center',
    },
    actionLabel: { ...typography.caption, color: palette.text, textAlign: 'center', fontSize: 11, lineHeight: 14 },
    balanceCard: { backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.border, borderRadius: 18, padding: 12, gap: 12 },
    metricsRow: { flexDirection: 'row', alignItems: 'stretch', gap: 5 },
    balanceEye: { minWidth: 32, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
    metricCard: { flex: 1, gap: 3, justifyContent: 'space-between', minWidth: 0, paddingHorizontal: 4 },
    metricDivider: { borderLeftColor: palette.border, borderLeftWidth: 1, paddingLeft: 8 },
    metricLabel: { ...typography.caption, fontSize: 10, lineHeight: 14, color: palette.muted },
    metricValue: { ...typography.bodyBold, fontSize: 15, lineHeight: 20, color: palette.text },
    metricAccent: { color: palette.primary },
    hubLink: {
      minHeight: 48, borderRadius: 13, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center',
      gap: 9, backgroundColor: palette.primaryTint, borderWidth: 1, borderColor: palette.primaryLight,
    },
    hubHeading: { ...typography.captionBold, color: palette.primary, flex: 1, fontSize: 12 },
    section: { gap: 4 },
    panelHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    panelTitle: { ...typography.subheading, color: palette.text, fontSize: 15, fontWeight: '700' },
    seeAllButton: { minWidth: 48, minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 3 },
    seeAllText: { ...typography.captionBold, color: palette.primary, fontSize: 11 },
    panelCard: { backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.border, borderRadius: 16, padding: 12, gap: 14 },
    suggestions: { gap: 8, marginBottom: 4 },
    tipRow: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
    tipIconBox: { width: 45, height: 45, borderRadius: 23, backgroundColor: palette.primaryTint, alignItems: 'center', justifyContent: 'center' },
    tipDetails: { flex: 1, alignItems: 'flex-start', gap: 4 },
    tipBadge: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 5, backgroundColor: palette.primaryTint },
    tipBadgeText: { ...typography.captionBold, color: palette.primary, fontSize: 10, lineHeight: 14 },
    tipBody: { ...typography.body, fontSize: 13, lineHeight: 19, color: palette.text },
    tipProgressBlock: { gap: 4 },
    tipTrack: { height: 4, borderRadius: 3, backgroundColor: palette.borderStrong, overflow: 'hidden' },
    tipFill: { height: '100%', backgroundColor: palette.primary },
    tipProgress: { ...typography.caption, fontSize: 10, color: palette.muted },
    txList: { gap: 1, backgroundColor: palette.surface, borderRadius: 13, overflow: 'hidden' },
    txRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 55, paddingVertical: 9, paddingHorizontal: 10, backgroundColor: palette.background },
    txIconBox: { width: 40, height: 40, borderRadius: 12, backgroundColor: palette.surfaceAlt, alignItems: 'center', justifyContent: 'center' },
    txInfo: { flex: 1, gap: 2, minWidth: 0 },
    txTitle: { ...typography.bodyBold, color: palette.text, fontSize: 13 },
    txMeta: { ...typography.caption, color: palette.muted, fontSize: 10 },
    txAmount: { ...typography.bodyBold, color: palette.dangerText, fontSize: 13 },
    txAmountIncome: { color: palette.successText },
    emptyBox: { paddingVertical: spacing.md, alignItems: 'center' },
    emptyText: { ...typography.body, color: palette.muted },
    pressed: { opacity: 0.78 },
  });
}

export default HomeAiHubSection;
