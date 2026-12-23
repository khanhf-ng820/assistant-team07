import { StyleSheet, Text, View } from 'react-native';
import { type ComponentColors, useThemedStyles } from '../../context/ThemeContext';
import type { DayCloseContextValue } from '../../savings/DayCloseContext';
import { typography } from '../../theme';
import { PressableScale } from '../PressableScale';

/** Why the last day could not be settled, with a way to try again. */
export function DayCloseNotice({ dayClose }: { dayClose: DayCloseContextValue | null }) {
  const styles = useThemedStyles(makeStyles);
  if (!dayClose?.error) return null;
  return (
    <View style={styles.box} testID="day-close-error">
      <Text accessibilityLiveRegion="polite" style={styles.text}>Chưa tính xong ngày hôm trước. {dayClose.error}</Text>
      <PressableScale
        testID="day-close-retry" accessibilityRole="button" accessibilityLabel="Tính lại ngày hôm trước" onPress={dayClose.retry}
        style={styles.retry}
      >
        <Text style={styles.retryText}>Thử lại</Text>
      </PressableScale>
    </View>
  );
}

const makeStyles = (colors: ComponentColors) =>
  StyleSheet.create({
    box: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, padding: 12, borderRadius: 16, backgroundColor: colors.warningSoft },
    text: { ...typography.caption, color: colors.dangerText, flex: 1 },
    retry: { minHeight: 48, minWidth: 48, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center' },
    retryText: { ...typography.captionBold, color: colors.primary },
  });
