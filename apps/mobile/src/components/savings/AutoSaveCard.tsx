import { useState } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';
import { type ComponentColors, useComponentColors, useThemeMode, useThemedStyles } from '../../context/ThemeContext';
import type { DayCloseContextValue } from '../../savings/DayCloseContext';
import { typography } from '../../theme';
import { DayCloseNotice } from './DayCloseNotice';
import { ShortDayQuestion } from './ShortDayQuestion';

/** The automatic saving: its switch, days that wait for an answer, and why a day could not be settled. */
export function AutoSaveCard({ dayClose }: { dayClose: DayCloseContextValue }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useComponentColors();
  const { palette } = useThemeMode();
  const [error, setError] = useState<string | null>(null);
  return (
    <View style={styles.card} testID="auto-save-card">
      <View style={styles.row}>
        <View style={styles.flex}>
          <Text style={styles.title}>Tự động đút heo</Text>
          <Text style={styles.meta}>Hết ngày còn dư thì cất đúng mục tiêu ngày, hôm sau báo bạn.</Text>
        </View>
        <Switch
          testID="auto-save-switch" accessibilityLabel="Tự động đút heo" value={dayClose.autoSave === true}
          onValueChange={(enabled) => void dayClose.setAutoSave(enabled).then((result) => setError(result.ok ? null : result.error))}
          trackColor={{ false: colors.borderStrong, true: palette.primary }} thumbColor="#FFFFFF"
        />
      </View>
      {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
      <DayCloseNotice dayClose={dayClose} />
      {dayClose.pending.map((day) => <ShortDayQuestion key={day.date} day={day} dayClose={dayClose} />)}
    </View>
  );
}

const makeStyles = (colors: ComponentColors) =>
  StyleSheet.create({
    flex: { flex: 1 },
    card: { backgroundColor: colors.surface, borderRadius: 18, borderWidth: 1, borderColor: colors.border, padding: 14, gap: 10 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
    title: { ...typography.bodyBold, color: colors.text },
    meta: { ...typography.caption, color: colors.muted },
    error: { ...typography.caption, color: colors.dangerText },
  });
