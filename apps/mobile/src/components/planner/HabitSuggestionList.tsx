import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { BUDGET_READ_ONLY_MESSAGE, useOptionalLedger } from '../../context/LedgerContext';
import { type ComponentColors, useThemeMode, useThemedStyles } from '../../context/ThemeContext';
import { type PlannerContextValue } from '../../planner/PlannerContext';
import type { HabitSuggestionItem } from '../../planner/types';
import { formatWeekdays, PART_OF_DAY_LABELS } from '../../planner/vietnamese';
import { radius, typography } from '../../theme';
import { formatVND } from '../../types/transaction';
import { AppIcon, CATEGORY_ICONS } from '../AppIcon';
import { PressableScale } from '../PressableScale';
import { SuggestionEditorSheet } from './PlannerSheets';

function reasonFor({ habit, when, needsAmount }: HabitSuggestionItem): string {
  const rhythm = [formatWeekdays(habit.weekdays), habit.partOfDay ? PART_OF_DAY_LABELS[habit.partOfDay].toLowerCase() : null]
    .filter(Boolean)
    .join(', ');
  if (!needsAmount) return rhythm;
  return `${rhythm}. Giá hay đổi, ${when === 'today' ? 'mức này vừa với ngân sách còn lại' : 'nên để dành tối đa mức này'}`;
}

/** Suggested entries from the student's habits. Nothing is recorded until "Ghi" or "Đặt lịch" is tapped. */
export function HabitSuggestionList({ planner, limit = 3, onMessage }: {
  planner: PlannerContextValue; limit?: number; onMessage: (message: string) => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const { palette } = useThemeMode();
  const [editing, setEditing] = useState<HabitSuggestionItem | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  /** The suggestion and amount the student was warned about; anything else asks again. */
  const [largeKey, setLargeKey] = useState<string | null>(null);
  const isRunning = useRef(false);
  const ledger = useOptionalLedger();
  const isReadOnly = ledger?.isBudgetReadOnly ?? false;
  const keyOf = (item: HabitSuggestionItem) => `${item.id}:${item.suggestedVnd}`;
  const { suggestions } = planner;
  const shown = showAll ? suggestions : suggestions.slice(0, limit);

  const run = async (item: HabitSuggestionItem, action: 'confirm' | 'dismiss') => {
    if (isRunning.current) return;
    isRunning.current = true;
    setBusyId(item.id);
    setError(null);
    const result = await (action === 'confirm'
      ? planner.confirmSuggestion(item, undefined, { confirmLargeAmount: largeKey === keyOf(item) })
      : planner.dismissSuggestion(item));
    isRunning.current = false;
    setBusyId(null);
    if (!result.ok) {
      setError(result.error);
      if (result.needsLargeConfirmation) setLargeKey(keyOf(item));
    } else if (action === 'confirm') {
      onMessage(item.when === 'today' ? `Đã ghi “${item.habit.title}”` : `Đã đặt lịch “${item.habit.title}” cho ngày mai`);
    }
  };

  return (
    <>
      {isReadOnly && !ledger?.isHydratingBudget ? (
        <Text style={styles.readOnly} testID="suggestions-read-only">{BUDGET_READ_ONLY_MESSAGE}</Text>
      ) : null}
      {shown.map((item) => {
        // Tomorrow's suggestion becomes a plan on this phone; today's writes money to the ledger.
        const isBlocked = isReadOnly && item.when === 'today';
        const isDisabled = busyId !== null || isBlocked;
        const isLarge = largeKey === keyOf(item);
        return (
          <View key={item.id} style={styles.item} testID={`suggestion-${item.id}`}>
            <View style={styles.row}>
              <View style={styles.iconBox}>
                <AppIcon name={CATEGORY_ICONS[item.habit.categoryId]} color={palette.primary} size={22} />
              </View>
              <View style={styles.details}>
                <View style={styles.titleRow}>
                  <Text style={styles.title} numberOfLines={1}>{item.habit.title}</Text>
                  <Text style={styles.amount}>{item.needsAmount ? '~' : ''}{formatVND(item.suggestedVnd)}</Text>
                </View>
                <Text style={styles.reason}>
                  <Text style={styles.when}>{item.when === 'today' ? 'Hôm nay' : 'Ngày mai'}</Text>
                  {'  '}{reasonFor(item)}
                </Text>
              </View>
            </View>
            <View style={styles.actions}>
              <PressableScale
                accessibilityRole="button" accessibilityLabel={`Bỏ qua ${item.habit.title}`} disabled={busyId !== null}
                onPress={() => void run(item, 'dismiss')} style={styles.action} testID={`suggestion-dismiss-${item.id}`}
              >
                <Text style={styles.actionText}>Bỏ qua</Text>
              </PressableScale>
              <PressableScale
                accessibilityRole="button" accessibilityLabel={`Sửa ${item.habit.title}`} disabled={isDisabled}
                accessibilityState={{ disabled: isDisabled }}
                onPress={() => setEditing(item)} style={[styles.action, isBlocked && styles.disabled]} testID={`suggestion-edit-${item.id}`}
              >
                <Text style={styles.actionText}>Sửa</Text>
              </PressableScale>
              <PressableScale
                accessibilityRole="button" accessibilityLabel={`Xác nhận ${isLarge ? 'khoản lớn ' : ''}${item.habit.title}`} disabled={isDisabled}
                accessibilityState={{ disabled: isDisabled }}
                onPress={() => (item.needsAmount ? setEditing(item) : void run(item, 'confirm'))}
                style={[styles.action, styles.confirm, isBlocked && styles.disabled]} testID={`suggestion-confirm-${item.id}`}
              >
                <Text style={[styles.actionText, styles.confirmText]}>
                  {isLarge ? 'Xác nhận khoản lớn' : item.when === 'today' ? 'Xác nhận' : 'Đặt lịch'}
                </Text>
              </PressableScale>
            </View>
          </View>
        );
      })}
      {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
      {suggestions.length > limit ? (
        <PressableScale accessibilityRole="button" onPress={() => setShowAll(!showAll)} style={styles.more} testID="suggestions-more">
          <Text style={styles.moreText}>{showAll ? 'Thu gọn' : `Xem thêm ${suggestions.length - limit} gợi ý`}</Text>
        </PressableScale>
      ) : null}
      {editing ? (
        <SuggestionEditorSheet key={editing.id} item={editing} onClose={() => setEditing(null)} onSaved={onMessage} />
      ) : null}
    </>
  );
}

const makeStyles = (colors: ComponentColors) =>
  StyleSheet.create({
    item: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 16, padding: 12, gap: 10 },
    row: { flexDirection: 'row', gap: 12, alignItems: 'center' },
    iconBox: { width: 45, height: 45, borderRadius: 23, backgroundColor: colors.primaryTint, alignItems: 'center', justifyContent: 'center' },
    details: { flex: 1, gap: 2 },
    titleRow: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
    title: { ...typography.bodyBold, fontSize: 14, color: colors.text, flex: 1 },
    amount: { ...typography.bodyBold, fontSize: 14, color: colors.text },
    reason: { ...typography.caption, fontSize: 12, lineHeight: 17, color: colors.muted },
    when: { ...typography.captionBold, fontSize: 12, color: colors.primary },
    actions: { flexDirection: 'row', gap: 8 },
    action: {
      flex: 1, minHeight: 48, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center',
      borderWidth: 1, borderColor: colors.border,
    },
    actionText: { ...typography.captionBold, color: colors.text },
    confirm: { backgroundColor: colors.primaryButton, borderColor: colors.primaryButton, flex: 1.3 },
    confirmText: { color: colors.background, textAlign: 'center' },
    disabled: { opacity: 0.45 },
    readOnly: { ...typography.caption, color: colors.warningText, backgroundColor: colors.warningSoft, borderRadius: radius.md, padding: 10 },
    error: { ...typography.caption, color: colors.dangerText },
    more: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
    moreText: { ...typography.captionBold, color: colors.primary },
  });
