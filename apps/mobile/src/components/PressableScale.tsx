import React, { useCallback, useMemo, useState } from 'react';
import {
  Animated,
  GestureResponderEvent,
  Pressable,
  PressableProps,
  PressableStateCallbackType,
  StyleProp,
  StyleSheet,
  ViewStyle,
} from 'react-native';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export interface PressScaleOptions {
  activeScale?: number;
  activeOpacity?: number;
  disabled?: boolean | null;
}

export function usePressScaleAnimation({
  activeScale = 0.96,
  activeOpacity = 0.85,
  disabled = false,
}: PressScaleOptions = {}) {
  const [scaleAnim] = useState(() => new Animated.Value(1));
  const [opacityAnim] = useState(() => new Animated.Value(1));

  const animateTo = useCallback(
    (scale: number, opacity: number) => {
      Animated.parallel([
        Animated.spring(scaleAnim, {
          toValue: scale,
          useNativeDriver: true,
          speed: 35,
          bounciness: 6,
        }),
        Animated.timing(opacityAnim, {
          toValue: opacity,
          duration: 90,
          useNativeDriver: true,
        }),
      ]).start();
    },
    [opacityAnim, scaleAnim]
  );

  const onPressIn = useCallback(() => {
    if (!disabled) {
      animateTo(activeScale, activeOpacity);
    }
  }, [activeOpacity, activeScale, animateTo, disabled]);

  const onPressOut = useCallback(() => {
    animateTo(1, 1);
  }, [animateTo]);

  const animatedStyle = useMemo(
    () =>
      disabled
        ? undefined
        : {
            opacity: opacityAnim,
            transform: [{ scale: scaleAnim }],
          },
    [disabled, opacityAnim, scaleAnim]
  );

  return { onPressIn, onPressOut, animatedStyle, scaleAnim, opacityAnim };
}

export interface PressableScaleProps extends Omit<PressableProps, 'style'> {
  style?:
    | StyleProp<ViewStyle>
    | ((state: PressableStateCallbackType) => StyleProp<ViewStyle>);
  activeScale?: number;
  activeOpacity?: number;
}

export function PressableScale({
  children,
  style,
  activeScale = 0.96,
  activeOpacity = 0.85,
  disabled,
  onPressIn,
  onPressOut,
  ...rest
}: PressableScaleProps) {
  const [pressed, setPressed] = useState(false);
  const {
    onPressIn: animatePressIn,
    onPressOut: animatePressOut,
    scaleAnim,
    opacityAnim,
  } = usePressScaleAnimation({ activeScale, activeOpacity, disabled });

  const handlePressIn = (event: GestureResponderEvent) => {
    if (!disabled) {
      setPressed(true);
      animatePressIn();
    }
    onPressIn?.(event);
  };

  const handlePressOut = (event: GestureResponderEvent) => {
    setPressed(false);
    animatePressOut();
    onPressOut?.(event);
  };

  const baseStyle = typeof style === 'function' ? style({ pressed }) : style;
  const flatBaseStyle = baseStyle ? StyleSheet.flatten(baseStyle) : undefined;
  const callerTransforms = Array.isArray(flatBaseStyle?.transform) ? flatBaseStyle.transform : [];
  const styleItems = Array.isArray(baseStyle) ? baseStyle : [baseStyle];
  const composedAnimatedStyle = disabled
    ? undefined
    : {
        opacity: opacityAnim,
        transform: [...callerTransforms, { scale: scaleAnim }],
      };

  return (
    <AnimatedPressable
      {...rest}
      disabled={disabled}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      style={[...styleItems, composedAnimatedStyle]}
    >
      {typeof children === 'function' ? children({ pressed }) : children}
    </AnimatedPressable>
  );
}

export default PressableScale;
