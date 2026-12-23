import { StyleSheet, Text } from 'react-native';
import { useThemeMode } from '../context/ThemeContext';
import { radius, typography } from '../theme';
import { PressableScale } from './PressableScale';

/** One choice in a row of filters. The same look on every screen that filters a list. */
export function FilterChip({ label, selected, onPress, role = 'button', accessibilityLabel = label, testID }: {
  label: string; selected: boolean; onPress: () => void; role?: 'button' | 'tab'; accessibilityLabel?: string; testID?: string;
}) {
  const { palette } = useThemeMode();
  return (
    <PressableScale
      accessibilityRole={role}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[
        styles.chip,
        { backgroundColor: selected ? palette.primaryTint : palette.surface, borderColor: selected ? palette.primary : palette.border },
      ]}
      testID={testID}
    >
      <Text style={[styles.label, { color: selected ? palette.primaryDark : palette.muted }]}>{label}</Text>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  chip: {
    minWidth: 48, minHeight: 48, paddingHorizontal: 16, borderRadius: radius.full, borderWidth: 1,
    alignItems: 'center', justifyContent: 'center',
  },
  label: { ...typography.captionBold, fontSize: 13 },
});
