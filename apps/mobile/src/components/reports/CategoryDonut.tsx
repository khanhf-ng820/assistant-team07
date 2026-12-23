import { StyleSheet, View } from 'react-native';
import Svg, { Circle, G } from 'react-native-svg';

const SIZE = 144;
const STROKE = 18;
const RADIUS = (SIZE - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
/** Space between slices, in the same units as the circumference. */
const GAP = 3;

/** Share of each category as a ring; the caller's table names the colors and exact amounts. */
export function CategoryDonut({ slices, trackColor, children }: {
  slices: readonly { readonly key: string; readonly value: number; readonly color: string }[];
  trackColor: string;
  children: React.ReactNode;
}) {
  const visible = slices.filter(({ value }) => value > 0);
  const total = visible.reduce((sum, { value }) => sum + value, 0);
  const gap = visible.length > 1 ? GAP : 0;
  const arcs = visible.map(({ key, value, color }, index) => ({
    key,
    color,
    length: (value / total) * CIRCUMFERENCE,
    start: (visible.slice(0, index).reduce((sum, slice) => sum + slice.value, 0) / total) * CIRCUMFERENCE,
  }));
  return (
    <View style={styles.container}>
      <Svg width={SIZE} height={SIZE} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Circle cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} stroke={trackColor} strokeWidth={STROKE} fill="none" />
        <G rotation={-90} originX={SIZE / 2} originY={SIZE / 2}>
          {arcs.map(({ key, color, length, start }) => (
            <Circle
              key={key} cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} fill="none" stroke={color} strokeWidth={STROKE}
              strokeDasharray={[Math.max(1, length - gap), CIRCUMFERENCE]} strokeDashoffset={-start}
              testID={`donut-slice-${key}`}
            />
          ))}
        </G>
      </Svg>
      <View style={styles.center}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { width: SIZE, height: SIZE, alignSelf: 'center' },
  center: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', paddingHorizontal: STROKE + 4 },
});
