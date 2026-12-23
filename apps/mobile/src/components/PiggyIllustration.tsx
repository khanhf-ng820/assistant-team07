import { useEffect, useId } from 'react';
import {
  cancelAnimation, createAnimatedComponent, Easing, useAnimatedProps, useReducedMotion, useSharedValue, withRepeat, withSpring, withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, ClipPath, Defs, Ellipse, G, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { useThemeMode } from '../context/ThemeContext';
import { subscribeToTilt } from '../sensors/tilt';

const PIG_BODY = 'M26 43C24 25 38 16 61 16c11 0 20 3 28 10l10-9 1 15 10 7v18l-13 4-3 11H82l-2-10H48l-3 10H33l-2-12c-4-5-5-10-5-17Z';
const AnimatedPath = createAnimatedComponent(Path);

/** Body, outline and water per theme, so the pig stays readable on both card surfaces. */
export const PIGGY_COLORS = {
  light: { body: '#EAF7F3', outline: '#17544C', waterTop: '#4CC9B4', waterBottom: '#0F8F82', waterBack: '#9FE3D6', shadow: '#BFE0D9' },
  dark: { body: '#34403C', outline: '#D5F2E8', waterTop: '#4FE3B8', waterBottom: '#1C9C78', waterBack: '#2C7A63', shadow: '#101412' },
} as const;

/** `slope` tips the surface (rise over run) so the water stays level while the phone is tilted. */
export function pigWaterPath(level: number, phase: number, slope = 0): string {
  'worklet';
  const clamped = Math.max(0, Math.min(100, level));
  // The first percent fills the legs, so even early progress shows as water in the belly.
  const surface = 74 - Math.min(1, clamped / 4) * 14 - (clamped / 100) * 46;
  const edge = Math.min(1, clamped / 12, (100 - clamped) / 12);
  const amplitude = Math.min(2.1, clamped / 6, (100 - clamped) / 6);
  let path = '';
  for (let x = 20; x <= 120; x += 5) {
    const y = surface + Math.sin(x / 12 + phase) * amplitude + (x - 68) * slope * edge;
    path += `${x === 20 ? 'M' : 'L'}${x} ${y} `;
  }
  return `${path}L120 84 L20 84 Z`;
}

/** Small side-view piggy bank whose water level is the savings progress. */
export function PiggyIllustration({ width = 118, height = 82, progress = 0, animate = true }: {
  width?: number; height?: number; progress?: number; animate?: boolean;
}) {
  const { palette } = useThemeMode();
  const pig = PIGGY_COLORS[palette.mode];
  const safeProgress = Number.isFinite(progress) ? Math.max(0, Math.min(100, progress)) : 0;
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const clipId = `pig${id}`;
  const waterId = `water${id}`;
  const reducedMotion = useReducedMotion();
  const level = useSharedValue(safeProgress);
  const wave = useSharedValue(0);
  const slope = useSharedValue(0);
  const isMoving = animate && !reducedMotion && safeProgress > 0 && safeProgress < 100;

  useEffect(() => {
    level.value = reducedMotion || !animate ? safeProgress : withTiming(safeProgress, { duration: 400 });
    return () => cancelAnimation(level);
  }, [animate, level, reducedMotion, safeProgress]);

  useEffect(() => {
    wave.value = 0;
    if (isMoving) {
      wave.value = withRepeat(withTiming(Math.PI * 2, { duration: 2600, easing: Easing.linear }), -1);
    }
    return () => cancelAnimation(wave);
  }, [isMoving, wave]);

  useEffect(() => {
    if (!isMoving) {
      slope.value = 0;
      return;
    }
    // A loose spring lets the water overshoot and settle, like a real slosh.
    const unsubscribe = subscribeToTilt((next) => {
      slope.value = withSpring(next, { damping: 7, stiffness: 60, mass: 1 });
    });
    return () => {
      unsubscribe();
      cancelAnimation(slope);
    };
  }, [isMoving, slope]);

  const waterProps = useAnimatedProps(() => ({ d: pigWaterPath(level.value, wave.value, slope.value) }));
  const backWaterProps = useAnimatedProps(() => ({
    d: pigWaterPath(Math.min(100, level.value + 3), wave.value + 2.4, slope.value * 0.8),
  }));

  return (
    <Svg width={width} height={height} viewBox="0 0 120 84" accessibilityElementsHidden importantForAccessibility="no">
      <Defs>
        <ClipPath id={clipId}><Path d={PIG_BODY} /></ClipPath>
        <LinearGradient id={waterId} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={pig.waterTop} />
          <Stop offset="1" stopColor={pig.waterBottom} />
        </LinearGradient>
      </Defs>
      <Ellipse cx="64" cy="75" rx="42" ry="4" fill={pig.shadow} opacity={0.6} />
      <Path d="M26 38c-5-8-15-5-13 1 1 4 7 5 11 1" fill="none" stroke={pig.outline} strokeWidth={2.2} strokeLinecap="round" />
      <Path d={PIG_BODY} fill={pig.body} />
      {safeProgress > 0 ? (
        <G clipPath={`url(#${clipId})`}>
          <AnimatedPath d={pigWaterPath(Math.min(100, safeProgress + 3), 2.4)} animatedProps={backWaterProps} fill={pig.waterBack} />
          <AnimatedPath d={pigWaterPath(safeProgress, 0)} animatedProps={waterProps} fill={`url(#${waterId})`} />
        </G>
      ) : null}
      <Path d={PIG_BODY} fill="none" stroke={pig.outline} strokeWidth={2.2} strokeLinejoin="round" />
      <Path d="M53 21.5h15" fill="none" stroke={pig.outline} strokeWidth={3} strokeLinecap="round" />
      <Circle cx="93" cy="41" r="2.5" fill={pig.outline} />
      <Circle cx="106" cy="46" r="1.5" fill={pig.outline} />
    </Svg>
  );
}

export function PiggyMascot({ size = 42 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64" accessibilityElementsHidden importantForAccessibility="no">
      <Rect x="0" y="0" width="64" height="64" rx="13" fill="#FBE9D0" />
      <Path d="M16 26L13 10c0-3 13 2 18 11M48 26l4-16c0-3-13 2-18 11" fill="#E79462" stroke="#B86B44" strokeWidth={1.5} strokeLinejoin="round" />
      <Path d="M18 13l4 12M48 13l-4 12" stroke="#F6BA94" strokeWidth={3} strokeLinecap="round" />
      <Ellipse cx="32" cy="38" rx="22" ry="20" fill="#F3B784" />
      <Ellipse cx="32" cy="48" rx="13" ry="10" fill="#FDE0BF" />
      <Ellipse cx="32" cy="44" rx="8" ry="6" fill="#D98275" />
      <Circle cx="29" cy="44" r="1.3" fill="#754E42" /><Circle cx="35" cy="44" r="1.3" fill="#754E42" />
      <Circle cx="23" cy="34" r="4.2" fill="#47332B" /><Circle cx="41" cy="34" r="4.2" fill="#47332B" />
      <Circle cx="24" cy="32" r="1.5" fill="#FFF" /><Circle cx="42" cy="32" r="1.5" fill="#FFF" />
      <Ellipse cx="17" cy="41" rx="4.5" ry="2.3" fill="#E98A83" opacity={0.7} />
      <Ellipse cx="47" cy="41" rx="4.5" ry="2.3" fill="#E98A83" opacity={0.7} />
      <Path d="M28 51q4 4 8 0" fill="none" stroke="#A6634B" strokeWidth={1.6} strokeLinecap="round" />
    </Svg>
  );
}
