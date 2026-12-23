import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StyledIcon } from '../AppIcon';
import { useLedger } from '../../context/LedgerContext';
import { useNotifications } from '../../context/NotificationContext';
import { formatVnd } from '../../format';
import { radius, spacing, typography } from '../../theme';
import { type ComponentColors, useThemedStyles } from '../../context/ThemeContext';
import { formatVietnameseDate } from '../../types/transaction';

export function BudgetRecoveryModal() {
  const styles = useThemedStyles(makeStyles);
  const { isRecoveryModalOpen, recoveryPlan, closeRecoveryPreview } = useNotifications();
  const { openDaySheet } = useLedger();

  const handleViewDayTransactions = () => {
    const targetDate = recoveryPlan?.date;
    closeRecoveryPreview();
    if (targetDate) {
      openDaySheet(targetDate);
    }
  };

  return (
    <Modal
      testID="budget-recovery-modal"
      visible={isRecoveryModalOpen && recoveryPlan !== null}
      transparent
      animationType="slide"
      onRequestClose={closeRecoveryPreview}
    >
      <View
        accessibilityViewIsModal
        style={styles.overlay}
        testID="budget-recovery-overlay"
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Đóng kế hoạch điều chỉnh"
          onPress={closeRecoveryPreview}
          style={StyleSheet.absoluteFill}
        />

        <SafeAreaView edges={['bottom']} style={styles.sheet}>
          <View style={styles.headerRow}>
            <View style={styles.headerCopy}>
              <Text accessibilityRole="header" style={styles.title}>
                Kế hoạch điều chỉnh ngân sách
              </Text>
              {recoveryPlan ? (
                <Text style={styles.subtitle}>
                  {formatVietnameseDate(recoveryPlan.date)}
                </Text>
              ) : null}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Đóng"
              onPress={closeRecoveryPreview}
              hitSlop={8}
              style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}
              testID="recovery-modal-close"
            >
              <StyledIcon name="close" style={styles.closeIcon} />
            </Pressable>
          </View>

          {recoveryPlan ? (
            <ScrollView
              contentContainerStyle={styles.content}
              showsVerticalScrollIndicator={false}
            >
              <View style={styles.metricsGrid}>
                <View style={styles.metricCard}>
                  <Text style={styles.metricLabel}>Hạn mức ngày</Text>
                  <Text style={styles.metricValue}>
                    {formatVnd(recoveryPlan.dailyBudgetLimit)}
                  </Text>
                </View>

                <View style={styles.metricCard}>
                  <Text style={styles.metricLabel}>Đã chi hôm nay</Text>
                  <Text style={styles.metricValue}>
                    {formatVnd(recoveryPlan.spentToday)}
                  </Text>
                </View>

                <View style={[styles.metricCard, styles.metricDangerCard]}>
                  <Text style={styles.metricDangerLabel}>Đã vượt hạn mức</Text>
                  <Text style={styles.metricDangerValue} testID="recovery-overspent-amount">
                    {formatVnd(recoveryPlan.overspentAmount)}
                  </Text>
                </View>

                <View style={styles.metricCard}>
                  <Text style={styles.metricLabel}>Ngày còn lại trong tháng</Text>
                  <Text style={styles.metricValue}>
                    {recoveryPlan.remainingDaysInMonth} ngày
                  </Text>
                </View>
              </View>

              <View style={styles.suggestionCard}>
                <Text style={styles.suggestionHeading}>Đề xuất điều chỉnh</Text>
                <Text style={styles.suggestionSummary} testID="recovery-summary-text">
                  {recoveryPlan.summaryText}
                </Text>
                {recoveryPlan.overspentAmount > 0 && recoveryPlan.remainingDaysInMonth > 0 ? (
                  <View style={styles.suggestionHighlightRow}>
                    <Text style={styles.suggestionHighlightLabel}>
                      Hạn mức gợi ý mới mỗi ngày
                    </Text>
                    <Text style={styles.suggestionHighlightValue} testID="recovery-adjusted-allowance">
                      {formatVnd(recoveryPlan.adjustedDailyAllowance)}
                    </Text>
                  </View>
                ) : null}
              </View>

              <View style={styles.noticeBox}>
                <Text style={styles.noticeText}>
                  Đây chỉ là bản xem trước gợi ý — không tự động thay đổi mục tiêu tiết kiệm hay ghi nhận giao dịch.
                </Text>
                <Text style={styles.sourceText} testID="recovery-source-label">
                  {recoveryPlan.source === 'server_budget_summary'
                    ? 'Nguồn tính toán: /budget/summary'
                    : 'Nguồn tính toán: Ước tính từ sổ chi cục bộ'}
                </Text>
              </View>
            </ScrollView>
          ) : null}

          <View style={styles.actionsRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Xem giao dịch hôm nay"
              onPress={handleViewDayTransactions}
              style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}
              testID="recovery-view-transactions-button"
            >
              <Text style={styles.secondaryButtonText}>Xem giao dịch hôm nay</Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Đã hiểu"
              onPress={closeRecoveryPreview}
              style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
              testID="recovery-confirm-button"
            >
              <Text style={styles.primaryButtonText}>Đã hiểu</Text>
            </Pressable>
          </View>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const makeStyles = (colors: ComponentColors) => StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: colors.overlayBackdrop,
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    padding: spacing.lg,
    gap: spacing.lg,
    maxHeight: '85%',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  headerCopy: {
    flex: 1,
    gap: spacing.xs,
  },
  title: {
    ...typography.heading,
    color: colors.text,
    fontWeight: '700',
  },
  subtitle: {
    ...typography.caption,
    color: colors.muted,
  },
  closeButton: {
    minWidth: 48,
    minHeight: 48,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeIcon: {
    ...typography.subheading,
    fontWeight: '700',
    color: colors.muted,
  },
  content: {
    gap: spacing.md,
  },
  metricsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  metricCard: {
    width: '48%',
    backgroundColor: colors.background,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.xs,
  },
  metricDangerCard: {
    backgroundColor: colors.dangerLight,
    borderColor: colors.dangerSoft,
  },
  metricLabel: {
    ...typography.caption,
    color: colors.muted,
  },
  metricValue: {
    ...typography.bodyBold,
    color: colors.text,
  },
  metricDangerLabel: {
    ...typography.caption,
    color: colors.text,
  },
  metricDangerValue: {
    ...typography.bodyBold,
    color: colors.text,
  },
  suggestionCard: {
    backgroundColor: colors.primaryTint,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.primaryLight,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  suggestionHeading: {
    ...typography.captionBold,
    color: colors.primaryDark,
    textTransform: 'uppercase',
  },
  suggestionSummary: {
    ...typography.body,
    color: colors.text,
  },
  suggestionHighlightRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.primaryLight,
  },
  suggestionHighlightLabel: {
    ...typography.captionBold,
    color: colors.primaryDark,
  },
  suggestionHighlightValue: {
    ...typography.subheading,
    color: colors.primary,
    fontWeight: '700',
  },
  noticeBox: {
    backgroundColor: colors.surfaceSubtle,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.xs,
  },
  noticeText: {
    ...typography.caption,
    color: colors.muted,
  },
  sourceText: {
    ...typography.captionBold,
    color: colors.muted,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  secondaryButton: {
    flex: 1,
    minHeight: 48,
    borderRadius: radius.md,
    backgroundColor: colors.primaryTint,
    borderWidth: 1,
    borderColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
  },
  secondaryButtonText: {
    ...typography.captionBold,
    color: colors.primary,
    textAlign: 'center',
  },
  primaryButton: {
    flex: 1,
    minHeight: 48,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
  },
  primaryButtonText: {
    ...typography.bodyBold,
    color: colors.surface,
  },
  pressed: {
    opacity: 0.8,
  },
});
