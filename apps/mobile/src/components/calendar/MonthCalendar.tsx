import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { AppIcon } from '../AppIcon';
import { useLedger } from '../../context/LedgerContext';
import { useOptionalPlanner } from '../../planner/PlannerContext';
import { isPlannedOn } from '../../planner/engine';
import { useOptionalDayClose } from '../../savings/DayCloseContext';
import { addDays, todayInVietnam } from '../../savings/goal';
import { type } from '../../theme';
import { type ComponentColors, useComponentColors, useThemedStyles } from '../../context/ThemeContext';
import { formatCompactK, formatIsoDate, formatVND, parseIsoDate } from '../../types/transaction';
import { PressableScale } from '../PressableScale';

interface MonthCalendarProps {
  mode?: 'compact' | 'detailed';
  onOpenDetailed?: () => void;
}

const WEEK_DAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

export interface CalendarCellData {
  dayNumber: number;
  month: number;
  year: number;
  dateKey: string;
  isCurrentMonth: boolean;
  amount: number;
  incomeAmount: number;
  isOverBudget: boolean;
}

export function buildCalendarMatrix(
  year: number,
  month: number,
  dailySummaries: Record<string, { totalSpent: number; totalIncome?: number; isOverBudget: boolean }>
): CalendarCellData[] {
  const cells: CalendarCellData[] = [];

  // 1. Current month length
  const daysInCurrentMonth = new Date(year, month, 0).getDate();

  // 2. Monday-based first day of week (0 = Monday, ..., 6 = Sunday)
  const firstDayDate = new Date(year, month - 1, 1);
  const leadingDaysCount = (firstDayDate.getDay() + 6) % 7;

  // 3. Leading days from previous month
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevYear = month === 1 ? year - 1 : year;
  const daysInPrevMonth = new Date(prevYear, prevMonth, 0).getDate();

  for (let i = leadingDaysCount - 1; i >= 0; i--) {
    const dayNumber = daysInPrevMonth - i;
    const dateKey = formatIsoDate(prevYear, prevMonth, dayNumber);
    cells.push({
      dayNumber,
      month: prevMonth,
      year: prevYear,
      dateKey,
      isCurrentMonth: false,
      amount: 0,
      incomeAmount: 0,
      isOverBudget: false,
    });
  }

  // 4. Current month days
  for (let day = 1; day <= daysInCurrentMonth; day++) {
    const dateKey = formatIsoDate(year, month, day);
    const summary = dailySummaries[dateKey];
    cells.push({
      dayNumber: day,
      month,
      year,
      dateKey,
      isCurrentMonth: true,
      amount: summary ? summary.totalSpent : 0,
      incomeAmount: summary?.totalIncome ?? 0,
      isOverBudget: summary ? summary.isOverBudget : false,
    });
  }

  // 5. Trailing days from next month to complete 35- or 42-cell grid
  const totalCellsSoFar = cells.length;
  const targetCells = totalCellsSoFar <= 35 ? 35 : Math.ceil(totalCellsSoFar / 7) * 7;
  const trailingDaysCount = targetCells - totalCellsSoFar;

  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;

  for (let nextDay = 1; nextDay <= trailingDaysCount; nextDay++) {
    const dateKey = formatIsoDate(nextYear, nextMonth, nextDay);
    cells.push({
      dayNumber: nextDay,
      month: nextMonth,
      year: nextYear,
      dateKey,
      isCurrentMonth: false,
      amount: 0,
      incomeAmount: 0,
      isOverBudget: false,
    });
  }

  return cells;
}

export function MonthCalendar({
  mode = 'compact',
  onOpenDetailed,
}: MonthCalendarProps) {
  const styles = useThemedStyles(makeStyles);
  const colors = useComponentColors();
  const {
    selectedDate,
    setSelectedDate,
    openDaySheet,
    dailySummaries,
    activeYear,
    activeMonth,
    setActiveYearMonth,
  } = useLedger();

  const handlePrevMonth = () => {
    if (activeMonth === 1) {
      setActiveYearMonth(activeYear - 1, 12);
    } else {
      setActiveYearMonth(activeYear, activeMonth - 1);
    }
  };

  const handleNextMonth = () => {
    if (activeMonth === 12) {
      setActiveYearMonth(activeYear + 1, 1);
    } else {
      setActiveYearMonth(activeYear, activeMonth + 1);
    }
  };

  const calendarCells = buildCalendarMatrix(activeYear, activeMonth, dailySummaries);
  const todayKey = todayInVietnam();
  const parsedToday = parseIsoDate(todayKey);
  const isViewingCurrentMonth =
    activeYear === parsedToday.year && activeMonth === parsedToday.month;

  const planner = useOptionalPlanner();
  const plannedByDate = new Map<string, number>();
  planner
    ?.occurrences(formatIsoDate(activeYear, activeMonth, 1), formatIsoDate(activeYear, activeMonth, 31))
    .filter(({ plan }) => plan.monthDay === undefined)
    .forEach(({ plan, date }) =>
      plannedByDate.set(date, (plannedByDate.get(date) ?? 0) + (plan.kind === 'income' ? -plan.amountVnd : plan.amountVnd))
    );

  const streakDays = useOptionalDayClose()?.streak.days;
  const fixedItems = planner?.fixedItems ?? [];

  const handleJumpToToday = () => {
    setActiveYearMonth(parsedToday.year, parsedToday.month);
    setSelectedDate(todayKey);
  };

  const handleDayPress = (cell: CalendarCellData) => {
    if (!cell.isCurrentMonth) return;
    setSelectedDate(cell.dateKey);
    openDaySheet(cell.dateKey);
  };

  return (
    <View
      style={styles.container}
      testID={`month-calendar-${mode}`}
    >
      {/* Month Title & Arrow Controls */}
      <View style={styles.monthSelectorRow}>
        <PressableScale
          accessibilityRole={mode === 'compact' ? 'button' : 'header'}
          accessibilityLabel={
            mode === 'compact'
              ? `Tháng ${activeMonth} năm ${activeYear}. Bấm để xem lịch chi tiết`
              : `Tháng ${activeMonth} năm ${activeYear}`
          }
          onPress={mode === 'compact' ? onOpenDetailed : undefined}
          disabled={mode !== 'compact'}
          hitSlop={8}
          style={({ pressed }) => [
            styles.monthTitleButton,
            mode === 'compact' && pressed && styles.pressed,
          ]}
          testID="month-title-pressable"
        >
          <Text style={styles.monthTitleText}>
            Tháng {activeMonth} năm {activeYear}
          </Text>
        </PressableScale>

        <View style={styles.monthControls}>
          {!isViewingCurrentMonth ? (
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="Quay về hôm nay"
              onPress={handleJumpToToday}
              hitSlop={8}
              style={({ pressed }) => [styles.todayButton, pressed && styles.pressed]}
              testID="today-month-button"
            >
              <Text style={styles.todayButtonText}>Hôm nay</Text>
            </PressableScale>
          ) : null}
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Tháng trước"
            onPress={handlePrevMonth}
            hitSlop={8}
            style={({ pressed }) => [styles.arrowButton, pressed && styles.pressed]}
            testID="prev-month-button"
          >
            <AppIcon name="chevronLeft" size={19} color={colors.text} />
          </PressableScale>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Tháng sau"
            onPress={handleNextMonth}
            hitSlop={8}
            style={({ pressed }) => [styles.arrowButton, pressed && styles.pressed]}
            testID="next-month-button"
          >
            <AppIcon name="chevronRight" size={19} color={colors.text} />
          </PressableScale>
        </View>
      </View>

      {/* Week Day Labels (T2 .. CN) */}
      <View style={styles.weekRow}>
        {WEEK_DAYS.map((wd) => (
          <Text key={wd} style={styles.weekDayText}>
            {wd}
          </Text>
        ))}
      </View>

      {/* Calendar Grid */}
      <View style={styles.gridContainer}>
        {calendarCells.map((cell, index) => {
          const isSelected = cell.dateKey === selectedDate && cell.isCurrentMonth;
          const isToday = cell.dateKey === todayKey && cell.isCurrentMonth;
          const hasSpending = cell.amount > 0 && cell.isCurrentMonth;
          const hasIncome = cell.incomeAmount > 0 && cell.isCurrentMonth;
          const planned = cell.isCurrentMonth ? plannedByDate.get(cell.dateKey) : undefined;
          const fixedToday = cell.isCurrentMonth ? fixedItems.filter((item) => isPlannedOn(item, cell.dateKey)) : [];
          const isPayday = fixedToday.some(({ kind }) => kind === 'income');
          const bills = fixedToday.filter(({ kind }) => kind === 'expense');
          const isSaved = cell.isCurrentMonth && Boolean(streakDays?.has(cell.dateKey));
          // The bridge to the next day of the same week shows that the streak went on.
          const isLinked = isSaved && index % 7 < 6 && Boolean(calendarCells[index + 1]?.isCurrentMonth && streakDays?.has(addDays(cell.dateKey, 1)));
          const statusText = hasSpending
            ? cell.isOverBudget
              ? 'vượt ngân sách'
              : 'trong hạn mức'
            : 'chưa có chi tiêu';

          return (
            <PressableScale
              key={cell.dateKey}
              accessibilityRole="button"
              accessibilityLabel={`Ngày ${cell.dayNumber} tháng ${cell.month}, ${
                hasSpending
                  ? `${formatVND(cell.amount)}, trạng thái: ${statusText}`
                  : 'chưa có chi tiêu'
              }${hasIncome ? `, thu nhập ${formatVND(cell.incomeAmount)}` : ''}${
                planned !== undefined ? `, đã lên lịch ${planned < 0 ? 'nhận' : 'chi'} ${formatVND(Math.abs(planned))}` : ''
              }${isPayday ? ', ngày nhận lương, đầu tháng tài chính' : ''}${
                bills.length > 0 ? `, khoản cố định ${bills.map(({ title }) => title).join(', ')}` : ''
              }${isSaved ? ', đã đút heo' : ''}`}
              accessibilityHint={isToday ? 'Hôm nay' : undefined}
              accessibilityState={{ selected: isSelected }}
              onPress={() => handleDayPress(cell)}
              disabled={!cell.isCurrentMonth}
              hitSlop={6}
              activeScale={0.93}
              style={({ pressed }) => [
                styles.cell,
                mode === 'detailed' && styles.detailedCell,
                isSaved && styles.cellSaved,
                isPayday && styles.cellPayday,
                isToday && !isSelected && styles.cellToday,
                isSelected && styles.cellSelected,
                pressed && styles.pressed,
              ]}
              testID={`calendar-cell-${cell.dateKey}`}
            >
              {isLinked ? <View style={styles.link} testID={`streak-link-${cell.dateKey}`} /> : null}
              {isPayday ? (
                <View style={[styles.badge, styles.paydayBadge]} testID={`payday-${cell.dateKey}`}>
                  <AppIcon name="wallet" size={12} color={colors.warningText} />
                </View>
              ) : bills.length > 0 ? (
                <View style={[styles.badge, styles.billMark, isSelected && styles.billMarkSelected]} testID={`bill-${cell.dateKey}`} />
              ) : null}
              <Text
                style={[
                  styles.dayNumberText,
                  !cell.isCurrentMonth && styles.dayNumberDimmed,
                  isToday && !isSelected && styles.dayNumberToday,
                  isSelected && styles.dayNumberSelected,
                ]}
              >
                {cell.dayNumber}
              </Text>

              {/* In Detailed Mode: show compact amount under day */}
              {mode === 'detailed' && cell.isCurrentMonth ? (
                <Text
                  style={[
                    styles.amountText,
                    isSelected && styles.amountTextSelected,
                  ]}
                  numberOfLines={1}
                >
                  {cell.amount > 0 ? `−${formatCompactK(cell.amount)}` : ''}
                  {cell.amount === 0 && planned !== undefined ? (
                    <Text style={!isSelected && styles.plannedText}>{formatCompactK(Math.abs(planned))}</Text>
                  ) : null}
                </Text>
              ) : null}

              {hasIncome ? (
                <Text
                  style={[styles.amountText, styles.incomeAmountText, isSelected && styles.amountTextSelected]}
                  numberOfLines={1}
                  testID={`calendar-income-${cell.dateKey}`}
                >
                  +{formatCompactK(cell.incomeAmount)}
                </Text>
              ) : null}

              {/* Budget Status Indicator Dot (Green = within budget, Red = overspent) */}
              {hasSpending ? (
                <View
                  style={[
                    styles.statusDot,
                    cell.isOverBudget ? styles.dotOverBudget : styles.dotNormal,
                    isSelected && styles.dotSelected,
                  ]}
                  testID={`status-dot-${cell.dateKey}`}
                  accessibilityLabel={`Trạng thái ngân sách: ${statusText}`}
                />
              ) : planned !== undefined ? (
                <View style={[styles.statusDot, styles.dotPlanned, isSelected && styles.dotSelected]} testID={`planned-dot-${cell.dateKey}`} />
              ) : mode === 'detailed' || hasIncome ? (
                <View style={styles.statusDotPlaceholder} />
              ) : null}
            </PressableScale>
          );
        })}
      </View>

      {/* Status Legend Row */}
      <View style={styles.legendRow}>
        <View style={styles.legendItem}>
          <View style={[styles.legendDot, styles.dotNormal]} />
          <Text style={styles.legendText}>Bình thường</Text>
        </View>
        <View style={styles.legendItem}>
          <View style={[styles.legendDot, styles.dotOverBudget]} />
          <Text style={styles.legendText}>Vượt ngân sách</Text>
        </View>
        <View style={styles.legendItem}>
          <Text style={styles.incomeAmountText}>+</Text>
          <Text style={styles.legendText}>Khoản thu</Text>
        </View>
        <View style={styles.legendItem}>
          <View style={[styles.legendDot, styles.dotPlanned]} />
          <Text style={styles.legendText}>Đã lên lịch</Text>
        </View>
        <View style={styles.legendItem}>
          <AppIcon name="wallet" size={13} color={colors.warningText} />
          <Text style={styles.legendText}>Ngày lương</Text>
        </View>
        <View style={styles.legendItem}>
          <View style={styles.billMark} />
          <Text style={styles.legendText}>Khoản cố định</Text>
        </View>
        <View style={styles.legendItem}>
          <View style={styles.legendSaved} />
          <Text style={styles.legendText}>Đã đút heo</Text>
        </View>
      </View>
    </View>
  );
}

const makeStyles = (colors: ComponentColors) => StyleSheet.create({
  container: {
    paddingHorizontal: 16,
    gap: 6,
  },
  monthSelectorRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  monthTitleButton: {
    minHeight: 48,
    justifyContent: 'center',
  },
  monthTitleText: {
    ...type.subheading,
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
  },
  monthControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  todayButton: {
    minHeight: 48,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: colors.primaryTint,
    borderWidth: 1,
    borderColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  todayButtonText: {
    ...type.captionBold,
    color: colors.primaryDark,
    fontSize: 12,
    fontWeight: '700',
  },
  arrowButton: {
    minWidth: 48,
    minHeight: 48,
    width: 48,
    height: 48,
    borderRadius: 12,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  weekRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingVertical: 4,
  },
  weekDayText: {
    width: 40,
    textAlign: 'center',
    ...type.captionBold,
    color: colors.subtle,
    fontSize: 12,
  },
  gridContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 6,
  },
  cell: {
    width: '13.2%',
    minHeight: 48,
    height: 48,
    borderRadius: 20,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 2,
  },
  detailedCell: {
    minHeight: 64,
    height: 64,
    borderRadius: 10,
    paddingVertical: 3,
    justifyContent: 'space-between',
  },
  cellSaved: { backgroundColor: colors.successSoft, borderColor: colors.success },
  cellPayday: { borderColor: colors.warningText, borderWidth: 1.5 },
  link: { position: 'absolute', right: -7, width: 8, height: 4, top: '50%', marginTop: -2, backgroundColor: colors.success },
  badge: { position: 'absolute', top: 5, right: 7 },
  // On the corner, clear of a two-digit day.
  paydayBadge: { top: -5, right: -1, padding: 2, borderRadius: 9, backgroundColor: colors.warningSoft },
  billMark: { width: 7, height: 7, borderRadius: 2, backgroundColor: colors.warningText },
  billMarkSelected: { backgroundColor: colors.background },
  legendSaved: { width: 12, height: 8, borderRadius: 4, borderWidth: 1, borderColor: colors.success, backgroundColor: colors.successSoft },
  cellToday: {
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.primary,
  },
  cellSelected: {
    backgroundColor: colors.primary,
    borderWidth: 2,
    borderColor: colors.primary,
  },
  dayNumberText: {
    ...type.bodyBold,
    fontSize: 13,
    lineHeight: 17,
    color: colors.text,
  },
  dayNumberDimmed: {
    color: colors.borderStrong,
  },
  dayNumberToday: {
    color: colors.primary,
    fontWeight: '800',
  },
  dayNumberSelected: {
    color: colors.background,
    fontWeight: '800',
  },
  amountText: {
    ...type.caption,
    fontSize: 10,
    lineHeight: 13,
    color: colors.muted,
    fontWeight: '500',
  },
  amountTextSelected: {
    color: colors.background,
    fontWeight: '700',
  },
  incomeAmountText: { color: colors.successText, fontWeight: '700' },
  dotSelected: { width: 8, height: 8, borderRadius: 4, marginTop: 0, borderWidth: 1, borderColor: colors.background },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginTop: 2,
    alignSelf: 'center',
  },
  statusDotPlaceholder: {
    width: 6,
    height: 6,
    marginTop: 2,
  },
  legendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 14,
    rowGap: 4,
    paddingTop: 4,
    paddingHorizontal: 4,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  dotNormal: {
    backgroundColor: colors.success,
  },
  dotOverBudget: {
    backgroundColor: colors.danger,
  },
  dotPlanned: {
    backgroundColor: 'transparent',
    borderWidth: 1.5,
    borderColor: colors.blue,
  },
  plannedText: { color: colors.blue },
  legendText: {
    ...type.caption,
    color: colors.muted,
    fontSize: 12,
  },
  pressed: {
    opacity: 0.75,
  },
});
