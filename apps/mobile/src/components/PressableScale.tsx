import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  const activeAnimRef = useRef<Animated.CompositeAnimation | null>(null);

  const animateTo = useCallback(
    (scale: number, opacity: number) => {
      activeAnimRef.current?.stop();
      const anim = Animated.parallel([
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
      ]);
      activeAnimRef.current = anim;
      anim.start(() => {
        if (activeAnimRef.current === anim) {
          activeAnimRef.current = null;
        }
      });
    },
    [opacityAnim, scaleAnim]
  );

  const prevDisabledRef = useRef(Boolean(disabled));
  useEffect(() => {
    const isNowDisabled = Boolean(disabled);
    if (isNowDisabled && !prevDisabledRef.current) {
      activeAnimRef.current?.stop();
      activeAnimRef.current = null;
      scaleAnim.setValue(1);
      opacityAnim.setValue(1);
    }
    prevDisabledRef.current = isNowDisabled;
  }, [disabled, opacityAnim, scaleAnim]);

  useEffect(() => {
    return () => {
      activeAnimRef.current?.stop();
      activeAnimRef.current = null;
      scaleAnim.stopAnimation();
      opacityAnim.stopAnimation();
    };
  }, [opacityAnim, scaleAnim]);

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

  const isPressed = !disabled && pressed;
  const baseStyle = typeof style === 'function' ? style({ pressed: isPressed }) : style;
  const flatBaseStyle = baseStyle ? StyleSheet.flatten(baseStyle) : undefined;
  const callerTransforms = Array.isArray(flatBaseStyle?.transform) ? flatBaseStyle.transform : [];
  const callerOpacity = typeof flatBaseStyle?.opacity === 'number' ? flatBaseStyle.opacity : 1;
  const composedOpacity =
    callerOpacity === 1
      ? opacityAnim
      : opacityAnim.interpolate({
          inputRange: [0, 1],
          outputRange: [0, callerOpacity],
        });
  const styleItems = Array.isArray(baseStyle) ? baseStyle : [baseStyle];
  const composedAnimatedStyle = disabled
    ? undefined
    : {
        opacity: composedOpacity,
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
      {typeof children === 'function' ? children({ pressed: isPressed }) : children}
    </AnimatedPressable>
  );
}

export default PressableScale;
