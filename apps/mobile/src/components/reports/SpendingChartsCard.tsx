import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { ReportPeriod, SpendingReportResponse } from '../../api/contracts';
import { formatVnd } from '../../format';
import { type } from '../../theme';
import { useComponentColors, useThemedStyles } from '../../context/ThemeContext';
import { CATEGORIES, type CategoryId } from '../../types/transaction';
import { PressableScale } from '../PressableScale';

function displayCategoryName(rawCategory: string): string {
  return Object.hasOwn(CATEGORIES, rawCategory)
    ? CATEGORIES[rawCategory as CategoryId].name
    : rawCategory;
}

const PERIOD_OPTIONS: { key: ReportPeriod; label: string }[] = [
  { key: 'week', label: 'Tuần' },
  { key: 'month', label: 'Tháng' },
  { key: 'year', label: 'Năm' },
];

interface SpendingChartsCardProps {
  period: ReportPeriod;
  onChangePeriod: (next: ReportPeriod) => void;
  report: SpendingReportResponse;
}

function formatDdMmYyyy(isoDate: string): string {
  const [y, m, d] = isoDate.split('-');
  if (!y || !m || !d) return isoDate;
  return `${d}/${m}/${y}`;
}

function formatPeriodRangeText(
  period: ReportPeriod,
  startDate: string,
  endDate: string
): string {
  if (period === 'month') {
    const [y, m] = startDate.split('-');
    return `Kỳ thống kê: Tháng ${Number(m)}/${y} (${formatDdMmYyyy(startDate)} – ${formatDdMmYyyy(endDate)})`;
  }
  if (period === 'year') {
    const [y] = startDate.split('-');
    return `Kỳ thống kê: Năm ${y} (${formatDdMmYyyy(startDate)} – ${formatDdMmYyyy(endDate)})`;
  }
  return `Kỳ thống kê: ${formatDdMmYyyy(startDate)} – ${formatDdMmYyyy(endDate)}`;
}

export function SpendingChartsCard({
  period,
  onChangePeriod,
  report,
}: SpendingChartsCardProps) {
  const colors = useComponentColors();
  const styles = useThemedStyles(makeStyles);
  const SEGMENT_PALETTE = [colors.primary, colors.blue, colors.amber, colors.accentPink, colors.emerald, colors.accentPurple, colors.muted];
  const maxBar = Math.max(1, ...report.bars.map((b) => Math.max(b.total_expense, b.total_income)));

  return (
    <View style={styles.container}>
      <View style={styles.toggleRow} accessibilityRole="tablist">
        {PERIOD_OPTIONS.map((opt) => {
          const active = opt.key === period;
          return (
            <PressableScale
              key={opt.key}
              accessibilityRole="button"
              accessibilityLabel={`Xem theo ${opt.label}`}
              accessibilityState={{ selected: active }}
              onPress={() => onChangePeriod(opt.key)}
              activeScale={0.95}
              style={[styles.togglePill, active && styles.togglePillActive]}
              testID={`period-toggle-${opt.key}`}
            >
              <Text style={[styles.toggleText, active && styles.toggleTextActive]}>
                {opt.label}
              </Text>
            </PressableScale>
          );
        })}
      </View>

      <View style={styles.rangeBanner}>
        <Text style={styles.rangeText} testID="report-date-range">
          {formatPeriodRangeText(period, report.start_date, report.end_date)}
        </Text>
      </View>

      <View style={styles.card} testID="spending-bar-chart">
        <View style={styles.cardHeader}>
          <Text style={styles.cardTitle}>Biểu đồ thu chi</Text>
        </View>
        <View style={styles.flowTotals}>
          <View style={styles.flowTotal}>
            <Text style={styles.flowLabel}>Tổng thu</Text>
            <Text style={styles.incomeTotal} testID="report-total-income">+{formatVnd(report.total_income)}</Text>
          </View>
          <View style={styles.flowTotal}>
            <Text style={styles.flowLabel}>Tổng chi</Text>
            <Text style={styles.totalAmount} testID="report-total-expense">{formatVnd(report.total_expense)}</Text>
          </View>
        </View>
        <View style={styles.barsRow}>
          {report.bars.map((bar, idx) => {
            const barHeight = bar.total_expense > 0 ? Math.max(4, Math.round((bar.total_expense / maxBar) * 96)) : 0;
            const incomeHeight = bar.total_income > 0 ? Math.max(4, Math.round((bar.total_income / maxBar) * 96)) : 0;
            return (
              <View key={`${bar.label}-${idx}`} style={styles.barCol} testID={`bar-col-${bar.label}`}>
                <View style={styles.barTrack} accessibilityLabel={`${bar.label}: thu ${formatVnd(bar.total_income)}, chi ${formatVnd(bar.total_expense)}`}>
                  <View style={[styles.barFill, styles.incomeBar, { height: incomeHeight }]} testID={`income-bar-${bar.label}`} />
                  <View
                    style={[
                      styles.barFill,
                      { height: barHeight },
                    ]}
                    testID={`expense-bar-${bar.label}`}
                  />
                </View>
                <Text style={styles.barLabel} numberOfLines={1}>
                  {bar.label}
                </Text>
              </View>
            );
          })}
        </View>
      </View>

      <View style={styles.card} testID="category-donut-chart">
        <Text style={styles.cardTitle}>Phân bổ theo danh mục</Text>
        <View style={styles.donutSummary}>
          <View style={styles.donutRing}>
            <View style={styles.donutInner}>
              <Text style={styles.donutCenterLabel}>Tổng chi</Text>
              <Text style={styles.donutCenterValue}>{formatVnd(report.total_expense)}</Text>
            </View>
          </View>
          <View style={styles.stackedBar}>
            {report.categories.length === 0 ? (
              <View style={[styles.stackedSegment, { flex: 1, backgroundColor: colors.border }]} />
            ) : (
              report.categories.map((cat, idx) => (
                <View
                  key={cat.category}
                  style={[
                    styles.stackedSegment,
                    {
                      flex: Math.max(cat.percentage, 1),
                      backgroundColor: SEGMENT_PALETTE[idx % SEGMENT_PALETTE.length],
                    },
                  ]}
                />
              ))
            )}
          </View>
        </View>

        <View style={styles.table} testID="category-breakdown-table">
          {report.categories.length === 0 ? (
            <Text style={styles.emptyText} testID="report-empty-categories">
              Chưa có khoản chi nào trong kỳ này.
            </Text>
          ) : (
            report.categories.map((cat, idx) => {
              const dotColor = SEGMENT_PALETTE[idx % SEGMENT_PALETTE.length];
              return (
                <View key={cat.category} style={styles.tableRow} testID={`category-row-${idx}`}>
                  <View style={styles.catLeft}>
                    <View style={[styles.dot, { backgroundColor: dotColor }]} />
                    <Text style={styles.catName}>{displayCategoryName(cat.category)}</Text>
                  </View>
                  <View style={styles.catRight}>
                    <Text style={styles.catAmount}>{formatVnd(cat.amount)}</Text>
                    <Text style={styles.catPct}>{cat.percentage.toFixed(1)}%</Text>
                  </View>
                </View>
              );
            })
          )}
        </View>
      </View>
    </View>
  );
}

const makeStyles = (colors: ReturnType<typeof useComponentColors>) => StyleSheet.create({
  container: { gap: 16 },
  toggleRow: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceAlt,
    borderRadius: 14,
    padding: 4,
    gap: 4,
  },
  togglePill: {
    flex: 1,
    minHeight: 40,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  togglePillActive: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  toggleText: { ...type.bodyBold, color: colors.muted, fontSize: 13 },
  toggleTextActive: { color: colors.primary },
  rangeBanner: {
    backgroundColor: colors.primaryTint,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: colors.primaryLight,
    alignItems: 'center',
  },
  rangeText: {
    ...type.captionBold,
    color: colors.primaryDark,
    fontSize: 12,
    fontWeight: '600',
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 20,
    padding: 18,
    gap: 14,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cardTitle: { ...type.bodyBold, color: colors.text, fontSize: 15, fontWeight: '700' },
  totalAmount: { ...type.bodyBold, color: colors.danger, fontSize: 15, fontWeight: '700' },
  flowTotals: { flexDirection: 'row', gap: 8 },
  flowTotal: { flex: 1, gap: 3, minWidth: 0 },
  flowLabel: { ...type.caption, color: colors.muted },
  incomeTotal: { ...type.bodyBold, color: colors.successText, fontSize: 15 },
  barsRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    height: 120,
    gap: 4,
    paddingTop: 8,
  },
  barCol: { flex: 1, alignItems: 'center', gap: 6 },
  barTrack: { flex: 1, flexDirection: 'row', justifyContent: 'center', width: '100%', alignItems: 'flex-end', gap: 2 },
  barFill: { width: '36%', maxWidth: 16, borderRadius: 4, backgroundColor: colors.danger },
  incomeBar: { backgroundColor: colors.successText },
  barLabel: { ...type.caption, color: colors.muted, fontSize: 11 },
  donutSummary: { alignItems: 'center', gap: 12 },
  donutRing: {
    width: 128,
    height: 128,
    borderRadius: 64,
    borderWidth: 14,
    borderColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  donutInner: { alignItems: 'center', gap: 2 },
  donutCenterLabel: { ...type.caption, color: colors.muted, fontSize: 11 },
  donutCenterValue: { ...type.bodyBold, color: colors.text, fontSize: 13, fontWeight: '700' },
  stackedBar: {
    flexDirection: 'row',
    height: 10,
    width: '100%',
    borderRadius: 5,
    overflow: 'hidden',
    gap: 2,
  },
  stackedSegment: { height: '100%' },
  table: { gap: 10, paddingTop: 4 },
  tableRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  catLeft: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  catName: { ...type.body, color: colors.text, fontSize: 14 },
  catRight: { alignItems: 'flex-end', gap: 2 },
  catAmount: { ...type.bodyBold, color: colors.text, fontSize: 14, fontWeight: '700' },
  catPct: { ...type.caption, color: colors.muted, fontSize: 12 },
  emptyText: { ...type.body, color: colors.muted, textAlign: 'center', paddingVertical: 8 },
});
