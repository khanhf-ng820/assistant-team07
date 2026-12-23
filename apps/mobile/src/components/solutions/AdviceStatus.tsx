import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { type ComponentColors, useThemeMode, useThemedStyles } from '../../context/ThemeContext';
import type { SpendingAdvice } from '../../reports/useSpendingAdvice';
import { typography } from '../../theme';
import { AppIcon } from '../AppIcon';
import { PressableScale } from '../PressableScale';

/** Where the suggestions come from, and the button that asks for new ones. */
export function AdviceStatus({ advice, source }: { advice: SpendingAdvice; source: string }) {
  const styles = useThemedStyles(makeStyles);
  const { palette } = useThemeMode();
  const { answeredAt, isRefreshing, notice, refresh } = advice;
  return (
    <View>
      <View style={styles.row}>
        <Text style={styles.source} testID="solution-source">{source}{answeredAt ? `, lúc ${answeredAt}` : ''}</Text>
        <PressableScale
          testID="solution-refresh" accessibilityRole="button" accessibilityLabel="Làm mới gợi ý"
          accessibilityState={{ disabled: isRefreshing, busy: isRefreshing }} disabled={isRefreshing} onPress={refresh} style={styles.refresh}
        >
          {isRefreshing ? <ActivityIndicator size="small" color={palette.primary} /> : <AppIcon name="refresh" size={17} color={palette.primary} />}
          <Text style={styles.refreshText}>{isRefreshing ? 'Đang xem lại' : 'Làm mới'}</Text>
        </PressableScale>
      </View>
      {notice ? <Text accessibilityLiveRegion="polite" style={styles.notice} testID="solution-notice">{notice}</Text> : null}
    </View>
  );
}

const makeStyles = (colors: ComponentColors) =>
  StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    source: { ...typography.caption, color: colors.muted, flex: 1 },
    refresh: { minHeight: 48, minWidth: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
    refreshText: { ...typography.captionBold, color: colors.primary },
    notice: { ...typography.caption, color: colors.warningText },
  });
