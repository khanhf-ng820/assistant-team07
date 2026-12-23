import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { type ComponentColors, useThemedStyles } from '../../context/ThemeContext';
import { formatVnd } from '../../format';
import type { DayResult } from '../../savings/dayClose';
import type { DayCloseContextValue, ShortDayAnswer } from '../../savings/DayCloseContext';
import { radius, typography } from '../../theme';
import { formatShortDate } from '../../types/transaction';
import { PressableScale } from '../PressableScale';

/** A day left less than its saving goal: put all of it into the jar, or keep it to spend. */
export function ShortDayQuestion({ day, dayClose }: { day: DayResult; dayClose: DayCloseContextValue }) {
  const styles = useThemedStyles(makeStyles);
  const isSaving = useRef(false);
  const [busy, setBusy] = useState<ShortDayAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);

  const answer = async (choice: ShortDayAnswer) => {
    if (isSaving.current) return;
    isSaving.current = true;
    setBusy(choice);
    const result = await dayClose.answer(day, choice);
    isSaving.current = false;
    setBusy(null);
    setError(result.ok ? null : result.error);
  };
  const choiceButton = (choice: ShortDayAnswer, title: string, effect: string) => (
    <PressableScale
      testID={`short-day-${choice}-${day.date}`} accessibilityRole="button" accessibilityLabel={`${title}. ${effect}`}
      accessibilityState={{ disabled: busy !== null, busy: busy === choice }} disabled={busy !== null}
      onPress={() => void answer(choice)} style={[styles.choice, choice === 'save' && styles.primary, busy !== null && styles.busy]}
    >
      <Text style={[styles.choiceTitle, choice === 'save' && styles.primaryText]}>{busy === choice ? 'Đang lưu…' : title}</Text>
      <Text style={[styles.choiceHint, choice === 'save' && styles.primaryText]}>{effect}</Text>
    </PressableScale>
  );
  const limit = (choice: ShortDayAnswer) => `Hôm nay chi tối đa ${formatVnd(dayClose.limitAfter(day, choice))}`;

  return (
    <View style={styles.card} testID={`short-day-${day.date}`}>
      <Text style={styles.title}>
        Ngày {formatShortDate(day.date).slice(0, 5)} chỉ còn dư {formatVnd(day.amountVnd)}, mục tiêu là {formatVnd(day.targetVnd)}.
      </Text>
      {choiceButton('save', 'Đút hết vào heo', `${limit('save')}, giữ chuỗi`)}
      {choiceButton('carry', 'Để dành chi tiêu', `${limit('carry')}, ngày đó mất chuỗi`)}
      {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const makeStyles = (colors: ComponentColors) =>
  StyleSheet.create({
    card: { gap: 8, padding: 14, borderRadius: 16, backgroundColor: colors.warningSoft },
    title: { ...typography.body, fontSize: 14, color: colors.text },
    choice: {
      minHeight: 56, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface,
      paddingHorizontal: 14, paddingVertical: 8, justifyContent: 'center',
    },
    primary: { backgroundColor: colors.primaryButton, borderColor: colors.primaryButton },
    choiceTitle: { ...typography.bodyBold, fontSize: 14, color: colors.text },
    choiceHint: { ...typography.caption, fontSize: 12, color: colors.muted },
    primaryText: { color: colors.background },
    busy: { opacity: 0.6 },
    error: { ...typography.caption, color: colors.dangerText },
  });
