import { useState } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';
import { useOptionalCoach } from '../../coach/CoachContext';
import { toMinutes, toTime } from '../../coach/engine';
import { MEAL_LABELS, type MealWindow } from '../../coach/types';
import { type ComponentColors, useComponentColors, useThemedStyles } from '../../context/ThemeContext';
import type { WriteResult } from '../../planner/types';
import { spacing, typography } from '../../theme';
import { PressableScale } from '../PressableScale';

const STEP_MINUTES = 15;
const SOURCE_LABELS: Record<MealWindow['source'], string> = {
  default: 'Chưa đủ dữ liệu để học giờ ăn của bạn',
  learned: 'CARENTA học từ các khoản ăn uống đã ghi',
  user: 'Bạn đã chỉnh',
};

/** Meal times in Habits: learned from food spending, and editable. */
export function MealWindowsCard() {
  const styles = useThemedStyles(makeStyles);
  const colors = useComponentColors();
  const coach = useOptionalCoach();
  const [error, setError] = useState<string | null>(null);
  if (!coach || coach.status !== 'ready') return null;
  const save = (change: Promise<WriteResult>) =>
    void change.then((result) => setError(result.ok ? null : result.error));

  const step = (window: MealWindow, edge: 'start' | 'end', delta: number) => {
    const label = edge === 'start' ? 'bắt đầu' : 'kết thúc';
    return (
      <PressableScale
        accessibilityRole="button" testID={`meal-${window.meal}-${edge}-${delta > 0 ? 'later' : 'earlier'}`}
        accessibilityLabel={`${MEAL_LABELS[window.meal]}: ${label} ${delta > 0 ? 'muộn' : 'sớm'} hơn 15 phút`}
        onPress={() => save(coach.setMealWindow(window.meal, (saved) => ({ [edge]: toTime(toMinutes(saved[edge]) + delta) })))}
        style={styles.step}
      >
        <Text style={styles.stepText}>{delta > 0 ? '+' : '−'}</Text>
      </PressableScale>
    );
  };

  return (
    <View style={styles.card} testID="meal-windows-card">
      <Text accessibilityRole="header" style={styles.title}>Khung giờ ăn</Text>
      <Text style={styles.meta}>
        {coach.document.settings.enabled && coach.document.settings.kinds.meal
          ? 'Qua giờ mà chưa thấy khoản ăn nào, CARENTA sẽ nhắc bạn.'
          : 'Bật Người quản lý chi tiêu AI để được nhắc khi quên ghi bữa ăn.'}
      </Text>
      {coach.document.mealWindows.map((window) => (
        <View key={window.meal} style={styles.meal} testID={`meal-window-${window.meal}`}>
          <View style={styles.row}>
            <View style={styles.flex}>
              <Text style={styles.name}>{MEAL_LABELS[window.meal]}: {window.start} – {window.end}</Text>
              <Text style={styles.meta}>{SOURCE_LABELS[window.source]}</Text>
            </View>
            <Switch
              testID={`meal-${window.meal}-enabled`} accessibilityLabel={`Nhắc ${MEAL_LABELS[window.meal].toLowerCase()}`} value={window.enabled}
              onValueChange={(enabled) => save(coach.setMealWindow(window.meal, () => ({ enabled })))}
              trackColor={{ false: colors.borderStrong, true: colors.primary }} thumbColor="#FFFFFF"
            />
          </View>
          {window.enabled ? (
            <View style={styles.row}>
              <Text style={styles.meta}>Từ</Text>{step(window, 'start', -STEP_MINUTES)}{step(window, 'start', STEP_MINUTES)}
              <Text style={styles.meta}>Đến</Text>{step(window, 'end', -STEP_MINUTES)}{step(window, 'end', STEP_MINUTES)}
            </View>
          ) : null}
          {window.source === 'user' ? (
            <PressableScale
              accessibilityRole="button" testID={`meal-${window.meal}-reset`} style={styles.reset}
              accessibilityLabel={`Để CARENTA tự học giờ ${MEAL_LABELS[window.meal].toLowerCase()}`}
              onPress={() => save(coach.resetMealWindow(window.meal))}
            >
              <Text style={styles.resetText}>Để CARENTA tự học lại</Text>
            </PressableScale>
          ) : null}
        </View>
      ))}
      {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const makeStyles = (colors: ComponentColors) =>
  StyleSheet.create({
    card: { backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.border, padding: 14, gap: spacing.sm },
    flex: { flex: 1 },
    title: { ...typography.bodyBold, fontSize: 15, color: colors.text },
    name: { ...typography.bodyBold, fontSize: 15, color: colors.text },
    meta: { ...typography.caption, color: colors.muted },
    meal: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.sm },
    row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48 },
    step: { width: 48, height: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primaryTint },
    stepText: { ...typography.bodyBold, fontSize: 18, color: colors.primaryDark },
    reset: { minHeight: 48, justifyContent: 'center' },
    resetText: { ...typography.captionBold, color: colors.primaryDark },
    error: { ...typography.caption, color: colors.dangerText },
  });
