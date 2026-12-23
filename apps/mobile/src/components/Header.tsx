import React from 'react';
import { type StyleProp, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { type ComponentColors, useThemedStyles } from '../context/ThemeContext';
import { spacing, typography } from '../theme';
import { BackButton } from './BackButton';

export interface HeaderProps {
  title: string;
  /** Text, or a small element such as a connection status. */
  subtitle?: React.ReactNode;
  onBack?: () => void;
  backAccessibilityLabel?: string;
  backDisabled?: boolean;
  backTestID?: string;
  /** Up to two lines for long titles; the header grows instead of cutting the text. */
  titleLines?: 1 | 2;
  rightAction?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/** The header of every screen below the tabs: back on the left, centered title, optional action on the right. */
export function Header({
  title,
  subtitle,
  onBack,
  backAccessibilityLabel,
  backDisabled,
  backTestID,
  titleLines = 1,
  rightAction,
  style,
  testID,
}: HeaderProps) {
  const styles = useThemedStyles(makeStyles);
  const titleText = (
    <Text accessibilityRole="header" ellipsizeMode="tail" numberOfLines={titleLines} style={[styles.title, subtitle ? styles.titleAbove : null]}>
      {title}
    </Text>
  );
  return (
    <View testID={testID} style={[styles.container, style]}>
      {onBack ? (
        <BackButton onPress={onBack} accessibilityLabel={backAccessibilityLabel} disabled={backDisabled} testID={backTestID} />
      ) : (
        <View style={styles.side} />
      )}
      {subtitle ? (
        <View style={styles.titleColumn}>
          {titleText}
          {typeof subtitle === 'string' ? <Text style={styles.subtitle} numberOfLines={1}>{subtitle}</Text> : subtitle}
        </View>
      ) : (
        titleText
      )}
      {rightAction ?? <View style={styles.side} />}
    </View>
  );
}

const makeStyles = (colors: ComponentColors) => StyleSheet.create({
  container: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
    backgroundColor: colors.surface,
  },
  side: { width: 48, flexShrink: 0 },
  titleColumn: { flex: 1, minWidth: 0 },
  title: {
    ...typography.subheading,
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '700',
    color: colors.text,
    flex: 1,
    flexShrink: 1,
    minWidth: 0,
    textAlign: 'center',
  },
  titleAbove: { flex: 0 },
  subtitle: { ...typography.caption, color: colors.muted, textAlign: 'center' },
});

export default Header;
