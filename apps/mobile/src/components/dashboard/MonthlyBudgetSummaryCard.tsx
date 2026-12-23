import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useLedger } from '../../context/LedgerContext';
import { type } from '../../theme';
import { type ComponentColors, useThemedStyles } from '../../context/ThemeContext';
import { formatShortDate, formatVND } from '../../types/transaction';

export function MonthlyBudgetSummaryCard() {
  const styles = useThemedStyles(makeStyles);
  const { monthlySummary, payday } = useLedger();
  const { fixedIncome, fixedSpent, startDate, endDate } = monthlySummary;

  return (
    <View style={styles.card} testID="monthly-budget-summary-card">
      {payday === 1 ? null : (
        <Text style={styles.period} testID="monthly-period">
          Tháng tài chính {formatShortDate(startDate)} – {formatShortDate(endDate)}
        </Text>
      )}
      {/* Row 1: Monthly adherence metric (carenta-implementation-plan §4 line 123) */}
      <View style={styles.row}>
        <Text style={styles.title}>Ngày trong hạn mức</Text>
        <Text
          style={styles.highlightTeal}
          testID="days-within-ratio"
          accessibilityLabel={`Ngày trong hạn mức: ${monthlySummary.daysWithinBudget}/${monthlySummary.daysEvaluated} ngày đã đánh giá`}
        >
          {monthlySummary.daysWithinBudget}/{monthlySummary.daysEvaluated} ngày đã đánh giá
        </Text>
      </View>

      {/* Row 2: Total Spent (derived dynamically from calendar aggregation) */}
      <View style={styles.row}>
        <Text style={styles.label}>Tổng chi tiêu</Text>
        <Text style={styles.amountValue} testID="monthly-total-spent">
          {formatVND(monthlySummary.totalSpent)}
        </Text>
      </View>

      {fixedSpent > 0 ? <Text style={styles.part} testID="monthly-fixed-spent">Gồm cố định {formatVND(fixedSpent)}</Text> : null}

      <View style={styles.row}>
        <Text style={styles.label}>Tổng thu nhập</Text>
        <Text style={styles.highlightTeal} testID="monthly-total-income">
          +{formatVND(monthlySummary.totalIncome)}
        </Text>
      </View>

      {fixedIncome > 0 ? <Text style={styles.part} testID="monthly-fixed-income">Gồm lương {formatVND(fixedIncome)}</Text> : null}

      {/* Row 3: Days Over Budget */}
      <View style={styles.row}>
        <Text style={styles.label}>Vượt ngân sách</Text>
        <Text style={monthlySummary.daysOverBudget > 0 ? styles.highlightDanger : styles.mutedValue} testID="days-over-budget">
          {monthlySummary.daysOverBudget} ngày
        </Text>
      </View>

      {/* Row 4: Unevaluated Days (carenta-implementation-plan §4 line 123) */}
      <View style={styles.row}>
        <Text style={styles.label}>Chưa đánh giá</Text>
        <Text style={styles.mutedValue} testID="days-unevaluated">
          {monthlySummary.daysUnevaluated} ngày
        </Text>
      </View>
    </View>
  );
}

const makeStyles = (colors: ComponentColors) => StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    padding: 12,
    gap: 5,
    marginHorizontal: 16,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    shadowColor: colors.shadow,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.04,
    shadowRadius: 10,
    elevation: 2,
  },
  part: { ...type.caption, fontSize: 12, color: colors.muted, textAlign: 'right', marginTop: -4 },
  period: { ...type.caption, color: colors.muted },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    ...type.bodyBold,
    color: colors.text,
    fontSize: 12,
    fontWeight: '700',
    flex: 1,
  },
  label: {
    ...type.body,
    color: colors.muted,
    fontSize: 12,
  },
  highlightTeal: {
    ...type.bodyBold,
    color: colors.primary,
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'right',
  },
  amountValue: {
    ...type.bodyBold,
    color: colors.text,
    fontSize: 13,
    fontWeight: '700',
  },
  highlightDanger: {
    ...type.bodyBold,
    color: colors.danger,
    fontSize: 13,
    fontWeight: '700',
  },
  mutedValue: {
    ...type.bodyBold,
    color: colors.muted,
    fontSize: 12,
    fontWeight: '600',
  },
});
