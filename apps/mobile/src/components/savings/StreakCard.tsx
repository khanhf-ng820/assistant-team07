import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, StyleSheet, Text, View } from 'react-native';
import { type ComponentColors, useThemeMode, useThemedStyles } from '../../context/ThemeContext';
import { useOptionalDayClose } from '../../savings/DayCloseContext';
import { typography } from '../../theme';
import { AppIcon } from '../AppIcon';

/** Days in a row with money going into the jar. The flame jumps once when the streak grows. */
export function StreakCard() {
  const styles = useThemedStyles(makeStyles);
  const { palette } = useThemeMode();
  const streak = useOptionalDayClose()?.streak;
  const [scale] = useState(() => new Animated.Value(1));
  const current = streak?.current ?? 0;
  const previous = useRef(current);

  useEffect(() => {
    const hasGrown = current > previous.current;
    previous.current = current;
    if (!hasGrown) return;
    let cancelled = false;
    const jump = () => {
      if (cancelled) return;
      Animated.sequence([
        Animated.timing(scale, { toValue: 1.35, duration: 160, useNativeDriver: true }),
        Animated.spring(scale, { toValue: 1, speed: 14, bounciness: 14, useNativeDriver: true }),
      ]).start();
    };
    AccessibilityInfo.isReduceMotionEnabled().then((isReduced) => {
      if (!isReduced) jump();
    }, jump);
    return () => {
      cancelled = true;
      scale.setValue(1);
    };
  }, [current, scale]);

  if (!streak) return null;
  const isActive = current > 0;
  return (
    <View
      accessible accessibilityLabel={`Chuỗi đút heo hiện tại ${current} ngày, dài nhất ${streak.best} ngày`}
      style={styles.card} testID="streak-card"
    >
      <Animated.View style={[styles.flame, !isActive && styles.flameOff, { transform: [{ scale }] }]}>
        <AppIcon name="flame" size={24} color={isActive ? palette.warningText : palette.muted} />
      </Animated.View>
      <View style={styles.flex}>
        <Text style={styles.title}>{isActive ? `Chuỗi ${current} ngày đút heo` : 'Chưa có chuỗi đút heo'}</Text>
        <Text style={styles.meta}>
          {isActive ? 'Hôm nay còn dư là chuỗi dài thêm.' : 'Ngày nào có tiền vào heo là chuỗi bắt đầu.'}
        </Text>
      </View>
      <View style={styles.best}>
        <Text style={styles.bestValue}>{streak.best}</Text>
        <Text style={styles.meta}>dài nhất</Text>
      </View>
    </View>
  );
}

const makeStyles = (colors: ComponentColors) =>
  StyleSheet.create({
    flex: { flex: 1 },
    card: {
      flexDirection: 'row', alignItems: 'center', gap: 12, marginHorizontal: 16, padding: 12, borderRadius: 16, borderWidth: 1,
      borderColor: colors.border, backgroundColor: colors.surface,
    },
    flame: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.warningSoft },
    flameOff: { backgroundColor: colors.surfaceAlt },
    title: { ...typography.bodyBold, fontSize: 15, color: colors.text },
    meta: { ...typography.caption, fontSize: 12, color: colors.muted },
    best: { alignItems: 'center', minWidth: 56 },
    bestValue: { ...typography.bodyBold, fontSize: 18, color: colors.primary },
  });
