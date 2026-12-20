import React from 'react';
import {
  ActivityIndicator,
  Animated,
  Pressable,
  StyleProp,
  StyleSheet,
  Text,
  TextStyle,
  ViewStyle,
} from 'react-native';
import { radius, spacing, typography } from '../theme';
import { useComponentColors, useThemeMode } from '../context/ThemeContext';
import { usePressScaleAnimation } from './PressableScale';

export interface ButtonProps {
  title: string;
  onPress?: () => void;
  variant?: 'primary' | 'secondary' | 'savings' | 'outline' | 'danger' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
  disabled?: boolean;
  loading?: boolean;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  icon?: React.ReactNode;
  testID?: string;
}

export type ButtonSize = NonNullable<ButtonProps['size']>;
export type ButtonVariant = NonNullable<ButtonProps['variant']>;

export function Button({
  title,
  onPress,
  variant = 'primary',
  size = 'md',
  disabled = false,
  loading = false,
  accessibilityLabel,
  style,
  textStyle,
  icon,
  testID,
}: ButtonProps) {
  const colors = useComponentColors();
  const { palette } = useThemeMode();
  const isInteractive = !disabled && !loading;
  const { onPressIn, onPressOut, animatedStyle } = usePressScaleAnimation({
    activeScale: 0.96,
    activeOpacity: 0.85,
    disabled: !isInteractive,
  });

  const flatStyle = style ? StyleSheet.flatten(style) : undefined;
  let wrapperLayoutStyle: ViewStyle | undefined;
  let innerStyle: ViewStyle | undefined;
  if (flatStyle) {
    const {
      flex,
      flexGrow,
      flexShrink,
      flexBasis,
      height,
      width,
      minWidth,
      maxWidth,
      alignSelf,
      margin,
      marginTop,
      marginBottom,
      marginLeft,
      marginRight,
      marginHorizontal,
      marginVertical,
      ...restStyle
    } = flatStyle;
    wrapperLayoutStyle = {
      ...(flex !== undefined ? { flex } : {}),
      ...(flexGrow !== undefined ? { flexGrow } : {}),
      ...(flexShrink !== undefined ? { flexShrink } : {}),
      ...(flexBasis !== undefined ? { flexBasis } : {}),
      ...(height !== undefined ? { height } : {}),
      ...(width !== undefined ? { width } : {}),
      ...(minWidth !== undefined ? { minWidth } : {}),
      ...(maxWidth !== undefined ? { maxWidth } : {}),
      ...(alignSelf !== undefined ? { alignSelf } : {}),
      ...(margin !== undefined ? { margin } : {}),
      ...(marginTop !== undefined ? { marginTop } : {}),
      ...(marginBottom !== undefined ? { marginBottom } : {}),
      ...(marginLeft !== undefined ? { marginLeft } : {}),
      ...(marginRight !== undefined ? { marginRight } : {}),
      ...(marginHorizontal !== undefined ? { marginHorizontal } : {}),
      ...(marginVertical !== undefined ? { marginVertical } : {}),
    };
    innerStyle = restStyle;
  }
  const shouldFillWrapper = Boolean(
    wrapperLayoutStyle &&
      (wrapperLayoutStyle.width !== undefined ||
        wrapperLayoutStyle.flex !== undefined ||
        wrapperLayoutStyle.flexGrow !== undefined ||
        wrapperLayoutStyle.flexBasis !== undefined ||
        wrapperLayoutStyle.alignSelf === 'stretch')
  );
  const shouldFillHeight = Boolean(
    wrapperLayoutStyle &&
      (wrapperLayoutStyle.height !== undefined ||
        wrapperLayoutStyle.flex !== undefined ||
        wrapperLayoutStyle.flexGrow !== undefined ||
        wrapperLayoutStyle.flexBasis !== undefined)
  );

  // Sizing maps (maintaining >= 48x48dp touch target)
  const sizeStyles: Record<ButtonSize, ViewStyle> = {
    sm: { minWidth: 48, minHeight: 48, paddingVertical: spacing.sm, paddingHorizontal: spacing.md },
    md: { minWidth: 48, minHeight: 48, paddingVertical: spacing.md, paddingHorizontal: spacing.lg },
    lg: { minWidth: 48, minHeight: 56, paddingVertical: spacing.md, paddingHorizontal: spacing.xl },
  };

  // Backgrounds & borders by variant
  const variantStyles: Record<ButtonVariant, ViewStyle> = {
    primary: { backgroundColor: colors.primary, borderWidth: 0 },
    secondary: { backgroundColor: colors.surfaceAlt, borderWidth: 0 },
    savings: { backgroundColor: colors.savings, borderWidth: 0 },
    outline: { backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.border },
    danger: { backgroundColor: colors.danger, borderWidth: 0 },
    ghost: { backgroundColor: 'transparent', borderWidth: 0 },
  };

  // Text color by variant
  const textColors: Record<ButtonVariant, string> = {
    primary: palette.onPrimary,
    secondary: colors.text,
    savings: palette.isDark ? palette.onPrimary : colors.text,
    outline: colors.text,
    danger: palette.isDark ? palette.background : colors.text,
    ghost: colors.primary,
  };

  return (
    <Animated.View style={[wrapperLayoutStyle, animatedStyle]}>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? title}
        accessibilityState={{ disabled: !isInteractive, busy: loading }}
        disabled={!isInteractive}
        onPress={onPress}
        onPressIn={onPressIn}
        onPressOut={onPressOut}
        style={({ pressed }) => [
          styles.base,
          sizeStyles[size],
          variantStyles[variant],
          shouldFillWrapper && styles.fillWrapper,
          shouldFillHeight && styles.fillHeight,
          disabled && styles.disabled,
          pressed && isInteractive && styles.pressed,
          innerStyle,
        ]}
      >
        {loading ? (
          <ActivityIndicator
            size="small"
            color={textColors[variant] ?? colors.surface}
            testID={`${testID ?? 'button'}-loading`}
          />
        ) : (
          <>
            {icon}
            <Text
              style={[
                typography.bodyBold,
                styles.label,
                { color: textColors[variant] },
                disabled && { color: colors.muted },
                textStyle,
              ]}
            >
              {title}
            </Text>
          </>
        )}
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  base: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    gap: spacing.sm,
  },
  fillWrapper: {
    width: '100%',
  },
  fillHeight: {
    flexGrow: 1,
  },
  pressed: {
    opacity: 0.85,
    transform: [{ scale: 0.99 }],
  },
  disabled: {
    opacity: 0.5,
  },
  label: {
    flexShrink: 1,
    textAlign: 'center',
  },
});

export default Button;
