import React, { useState } from 'react';
import {
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLedger } from '../../context/LedgerContext';
import { type } from '../../theme';
import { type ComponentColors, useComponentColors, useThemedStyles } from '../../context/ThemeContext';
import {
  CATEGORIES,
  formatVietnameseDate,
  formatVND,
  isIncomeTransaction,
} from '../../types/transaction';
import { useOptionalPlanner } from '../../planner/PlannerContext';
import { todayInVietnam } from '../../savings/goal';
import { AppIcon, CATEGORY_ICONS, StyledIcon } from '../AppIcon';
import { Button } from '../Button';
import { PlanEditorSheet } from '../planner/PlannerSheets';
import { PressableScale } from '../PressableScale';

interface DayTransactionsSheetProps {
  visible?: boolean;
  onClose?: () => void;
}

export function DayTransactionsSheet({ visible, onClose }: DayTransactionsSheetProps) {
  const styles = useThemedStyles(makeStyles);
  const colors = useComponentColors();
  const {
    isDaySheetOpen,
    closeDaySheet,
    selectedDate,
    getSummaryForDate,
    deleteTransaction,
    openManualEntry,
    showSuccessToast,
  } = useLedger();
  const planner = useOptionalPlanner();
  const [isPlanning, setIsPlanning] = useState(false);
  const isFuture = selectedDate > (planner?.today ?? todayInVietnam());
  const planned = planner?.occurrences(selectedDate, selectedDate) ?? [];

  const isSheetVisible = visible !== undefined ? visible : isDaySheetOpen;
  const handleClose = onClose || closeDaySheet;

  const daySummary = getSummaryForDate(selectedDate);
  const transactions = daySummary.transactions;
  const plannedTotal = (kind: 'income' | 'expense') =>
    planned.reduce((sum, { plan }) => (plan.kind === kind ? sum + plan.amountVnd : sum), 0);
  // A future day has no ledger entries yet, so its totals are what is scheduled.
  const totalAmount = isFuture ? plannedTotal('expense') : daySummary.totalSpent;
  const totalIncome = isFuture ? plannedTotal('income') : daySummary.totalIncome;
  const expenseCount = isFuture
    ? planned.filter(({ plan }) => plan.kind === 'expense').length
    : transactions.filter((tx) => !isIncomeTransaction(tx)).length;

  const handleConfirmDelete = (id: string, label: string, amount: number) => {
    Alert.alert(
      'Xóa giao dịch',
      `Bạn có chắc muốn xóa "${label}" (${formatVND(amount)})?`,
      [
        { text: 'Hủy', style: 'cancel' },
        {
          text: 'Xóa',
          style: 'destructive',
          onPress: () => {
            void deleteTransaction(id).then((res) => {
              if (!res.ok) {
                Alert.alert('Không thể xóa', res.error);
              }
            });
          },
        },
      ]
    );
  };

  return (
    <Modal
      testID="day-transactions-modal"
      visible={isSheetVisible}
      transparent
      animationType="slide"
      onRequestClose={handleClose}
    >
      <View style={styles.overlay}>
        <Pressable style={styles.backdrop} onPress={handleClose} testID="sheet-backdrop" />

        <SafeAreaView edges={['bottom']} style={styles.sheetContainer}>
          {/* Drag Handle Indicator */}
          <View style={styles.handleBar} />

          {/* Title Row with Accessible Close Button (>= 48dp touch target) */}
          <View style={styles.headerRow}>
            <View style={styles.headerTextGroup}>
              <Text accessibilityRole="header" style={styles.titleText}>
                Thu chi ngày đã chọn
              </Text>
              <Text style={styles.subtitleDateText} testID="selected-day-label">
                {formatVietnameseDate(selectedDate)}
              </Text>
            </View>

            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="Đóng chi tiết ngày"
              onPress={handleClose}
              hitSlop={8}
              style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}
              testID="close-day-sheet"
            >
              <StyledIcon name="close" style={styles.closeIcon} />
            </PressableScale>
          </View>

          {/* Daily Total Summary Card */}
          <View style={styles.summaryCard} testID="day-total-summary-card">
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>{isFuture ? 'Dự kiến chi' : daySummary.fixedSpent > 0 ? 'Chi trong ngày' : 'Tổng chi'}</Text>
              <Text style={styles.summaryAmountText} testID="day-total-amount">
                {formatVND(totalAmount)}
              </Text>
            </View>
            {!isFuture && daySummary.fixedSpent > 0 ? (
              <View style={styles.summaryRow}>
                <Text style={styles.summaryLabel}>Cố định, không tính vào ngày</Text>
                <Text style={styles.summaryAmountText} testID="day-fixed-amount">{formatVND(daySummary.fixedSpent)}</Text>
              </View>
            ) : null}
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>{isFuture ? 'Dự kiến thu' : 'Tổng thu'}</Text>
              <Text style={[styles.summaryAmountText, { color: colors.successText }]} testID="day-total-income">
                {totalIncome > 0 ? '+' : ''}{formatVND(totalIncome)}
              </Text>
            </View>
          </View>

          {/* Transaction Section Header */}
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionTitle}>Chi tiết giao dịch</Text>
            <Text style={styles.sectionCurrency}>{expenseCount} khoản chi</Text>
          </View>

          {/* Transaction List */}
          <ScrollView
            contentContainerStyle={styles.transactionsList}
            showsVerticalScrollIndicator={false}
            testID="transactions-scroll-view"
          >
            {planned.map(({ plan }) => (
              <View key={plan.id} style={[styles.txCard, styles.plannedCard]} testID={`planned-item-${plan.id}`}>
                <View style={[styles.categoryIconBox, styles.plannedIcon]}>
                  <AppIcon name={plan.kind === 'income' ? 'wallet' : CATEGORY_ICONS[plan.categoryId]} color={colors.blue} size={21} />
                </View>
                <View style={styles.txInfoCol}>
                  <Text style={styles.txTitle}>{plan.title}</Text>
                  <Text style={styles.txTimeText}>{plan.monthDay === undefined ? 'Đã lên lịch' : 'Cố định hằng tháng'}</Text>
                </View>
                <Text style={[styles.txAmountText, { color: plan.kind === 'income' ? colors.successText : colors.text }]}>
                  {plan.kind === 'income' ? '+' : '−'}{formatVND(plan.amountVnd)}
                </Text>
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel={`Bỏ lịch ${plan.title} ngày này`}
                  onPress={() => {
                    void planner?.skipOccurrence(plan.id, selectedDate).then((result) => {
                      if (!result.ok) Alert.alert('Chưa bỏ được lịch', result.error);
                    });
                  }}
                  style={styles.deleteButton}
                  testID={`skip-planned-${plan.id}`}
                >
                  <AppIcon name="close" color={colors.muted} size={18} />
                </PressableScale>
              </View>
            ))}
            {transactions.length === 0 && planned.length === 0 ? (
              <View style={styles.emptyState}>
                <Text style={styles.emptyText}>
                  {isFuture ? 'Chưa đặt lịch khoản nào cho ngày này.' : 'Chưa có giao dịch nào trong ngày này.'}
                </Text>
              </View>
            ) : (
              transactions.map((tx) => {
                const category = CATEGORIES[tx.categoryId] || CATEGORIES.other;
                const isIncome = isIncomeTransaction(tx);
                return (
                  <View
                    key={tx.id}
                    style={styles.txCard}
                    testID={`transaction-item-${tx.id}`}
                  >
                    {/* Category Icon */}
                    <View
                      style={styles.categoryIconBox}
                    >
                      <AppIcon name={isIncome ? 'wallet' : CATEGORY_ICONS[category.id]} color={colors.primary} size={21} />
                    </View>

                    {/* Transaction Details */}
                    <View style={styles.txInfoCol}>
                      <Text style={styles.txTitle}>{tx.note || category.name}</Text>
                      <Text style={styles.txTimeText}>{tx.fixed ? 'Cố định' : isIncome ? 'Khoản thu' : category.badgeLabel} · {tx.time}</Text>
                    </View>

                    {/* Amount and Time */}
                    <Text style={[styles.txAmountText, { color: isIncome ? colors.successText : colors.dangerText }]}>
                      {isIncome ? '+' : '−'}{formatVND(tx.amount)}
                    </Text>

                    <PressableScale
                      accessibilityRole="button"
                      accessibilityLabel={`Xóa giao dịch ${tx.note || category.name}`}
                      onPress={() =>
                        handleConfirmDelete(tx.id, tx.note || category.name, tx.amount)
                      }
                      style={styles.deleteButton}
                      testID={`delete-transaction-${tx.id}`}
                    >
                      <AppIcon name="trash" color={colors.muted} size={19} />
                    </PressableScale>
                  </View>
                );
              })
            )}
          </ScrollView>
          {!isFuture || planner ? (
            <Button
              testID="day-sheet-add"
              title={isFuture ? 'Đặt lịch thu chi ngày này' : 'Ghi khoản cho ngày này'}
              onPress={() => {
                if (isFuture) {
                  setIsPlanning(true);
                  return;
                }
                handleClose();
                openManualEntry({ amount: '0', categoryId: 'food', note: '', date: selectedDate });
              }}
              style={styles.addButton}
            />
          ) : null}
          {isPlanning ? (
            <PlanEditorSheet
              startDate={selectedDate}
              onClose={() => setIsPlanning(false)}
              onSaved={(title) => showSuccessToast(`Đã đặt lịch “${title}”`)}
            />
          ) : null}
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
  backdrop: {
    ...StyleSheet.absoluteFill,
  },
  sheetContainer: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 20,
    paddingTop: 12,
    maxHeight: '85%',
    shadowColor: colors.shadow,
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.1,
    shadowRadius: 20,
    elevation: 10,
  },
  handleBar: {
    width: 44,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.borderStrong,
    alignSelf: 'center',
    marginBottom: 12,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 16,
  },
  headerTextGroup: {
    gap: 4,
  },
  titleText: {
    ...type.heading,
    fontSize: 20,
    fontWeight: '700',
    color: colors.text,
  },
  subtitleDateText: {
    ...type.caption,
    fontSize: 13,
    color: colors.muted,
  },
  closeButton: {
    minWidth: 48,
    minHeight: 48,
    width: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeIcon: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.muted,
  },
  summaryCard: {
    gap: 6,
    backgroundColor: colors.primaryTint,
    borderWidth: 1,
    borderColor: colors.primaryLight,
    borderRadius: 20,
    paddingHorizontal: 18,
    paddingVertical: 14,
    marginBottom: 16,
  },
  // One total per line, so a large amount or larger system text wraps instead of being cut off.
  summaryRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 12 },
  summaryLabel: { ...type.caption, color: colors.muted, fontSize: 13 },
  summaryAmountText: { ...type.bodyBold, fontSize: 19, lineHeight: 26, fontWeight: '700', color: colors.text },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  sectionTitle: {
    ...type.bodyBold,
    color: colors.text,
    fontSize: 14,
    fontWeight: '700',
  },
  sectionCurrency: {
    ...type.caption,
    color: colors.subtle,
    fontSize: 12,
  },
  transactionsList: {
    gap: 8,
    paddingBottom: 4,
  },
  txCard: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    paddingLeft: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    gap: 12,
  },
  categoryIconBox: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: colors.primaryTint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  txInfoCol: {
    flex: 1,
    gap: 4,
  },
  txTitle: {
    ...type.bodyBold,
    color: colors.text,
    fontSize: 15,
  },
  txAmountText: {
    ...type.bodyBold,
    color: colors.text,
    fontSize: 15,
    fontWeight: '700',
  },
  txTimeText: {
    ...type.caption,
    color: colors.subtle,
    fontSize: 12,
  },
  deleteButton: { width: 48, height: 48, minWidth: 48, minHeight: 48, marginLeft: -8, alignItems: 'center', justifyContent: 'center' },
  plannedCard: { borderStyle: 'dashed', borderColor: colors.blue },
  plannedIcon: { backgroundColor: colors.infoSoft },
  addButton: { width: '100%', marginTop: 12, marginBottom: 12 },
  emptyState: {
    paddingVertical: 32,
    alignItems: 'center',
  },
  emptyText: {
    ...type.body,
    color: colors.muted,
  },
  pressed: {
    opacity: 0.7,
  },
});
