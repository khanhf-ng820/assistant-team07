import React from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useThemeMode } from '../context/ThemeContext';
import { radius, spacing, type } from '../theme';
import { PressableScale } from './PressableScale';

export interface ThemeToggleButtonProps {
  variant?: 'icon' | 'row';
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/** Accessible 48dp+ toggle switch for switching between Light Mode and Dark Mode. */
export function ThemeToggleButton({
  variant = 'icon',
  style,
  testID = 'theme-toggle-button',
}: ThemeToggleButtonProps) {
  const { isDark, palette, toggleMode } = useThemeMode();

  if (variant === 'row') {
    return (
      <PressableScale
        accessibilityRole="switch"
        accessibilityLabel="Chế độ giao diện tối"
        accessibilityHint="Chạm để chuyển đổi giữa giao diện sáng và tối"
        accessibilityState={{ checked: isDark }}
        onPress={toggleMode}
        hitSlop={4}
        style={({ pressed }) => [
          styles.rowContainer,
          {
            backgroundColor: palette.surfaceCard,
            borderColor: palette.border,
          },
          pressed && styles.pressed,
          style,
        ]}
        testID={testID}
      >
        <View style={styles.rowLeft}>
          <View
            style={[
              styles.rowIconWrap,
              { backgroundColor: isDark ? palette.primarySoft : palette.surfaceAlt },
            ]}
          >
            <Text style={styles.iconGlyph}>{isDark ? '🌙' : '☀️'}</Text>
          </View>
          <View style={styles.rowTextGroup}>
            <Text style={[styles.rowTitle, { color: palette.text }]}>Chế độ tối (Dark Mode)</Text>
            <Text style={[styles.rowSubtitle, { color: palette.muted }]}>
              {isDark ? 'Đang bật giao diện tối' : 'Đang bật giao diện sáng'}
            </Text>
          </View>
        </View>
        <View
          style={[
            styles.statePill,
            {
              backgroundColor: isDark ? palette.primary : palette.surfaceAlt,
              borderColor: isDark ? palette.primary : palette.border,
            },
          ]}
        >
          <Text
            style={[
              styles.statePillText,
              { color: isDark ? palette.onPrimary : palette.textSecondary },
            ]}
          >
            {isDark ? 'Bật' : 'Tắt'}
          </Text>
        </View>
      </PressableScale>
    );
  }

  return (
    <PressableScale
      accessibilityRole="switch"
      accessibilityLabel="Chế độ giao diện tối"
      accessibilityHint="Chạm để chuyển đổi giữa giao diện sáng và tối"
      accessibilityState={{ checked: isDark }}
      onPress={toggleMode}
      hitSlop={8}
      style={({ pressed }) => [
        styles.iconButton,
        {
          backgroundColor: isDark ? palette.surfaceElevated : palette.primaryTint,
          borderColor: palette.border,
        },
        pressed && styles.pressed,
        style,
      ]}
      testID={testID}
    >
      <Text style={styles.iconGlyph}>{isDark ? '☀️' : '🌙'}</Text>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  iconButton: {
    minWidth: 48,
    minHeight: 48,
    width: 48,
    height: 48,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconGlyph: {
    fontSize: 20,
  },
  rowContainer: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.lg,
    borderWidth: 1,
    gap: spacing.md,
  },
  rowLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  rowIconWrap: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowTextGroup: {
    flex: 1,
    gap: 2,
  },
  rowTitle: {
    ...type.bodyBold,
    fontSize: 14,
  },
  rowSubtitle: {
    ...type.caption,
    fontSize: 12,
  },
  statePill: {
    minWidth: 48,
    minHeight: 28,
    paddingHorizontal: 10,
    borderRadius: radius.full,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statePillText: {
    ...type.captionBold,
    fontSize: 12,
  },
  pressed: {
    opacity: 0.75,
  },
});
