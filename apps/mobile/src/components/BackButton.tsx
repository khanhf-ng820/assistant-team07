import { StyleSheet } from 'react-native';
import { useThemeMode } from '../context/ThemeContext';
import { AppIcon } from './AppIcon';
import { PressableScale } from './PressableScale';

/** The back control in every screen header, so all headers look and measure the same. */
export function BackButton({ onPress, accessibilityLabel = 'Quay lại', disabled = false, testID }: {
  onPress?: () => void; accessibilityLabel?: string; disabled?: boolean; testID?: string;
}) {
  const { palette } = useThemeMode();
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      disabled={disabled}
      onPress={onPress}
      style={styles.button}
      testID={testID}
    >
      <AppIcon name="chevronLeft" size={22} color={palette.text} />
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  button: { width: 48, height: 48, minWidth: 48, minHeight: 48, flexShrink: 0, alignItems: 'center', justifyContent: 'center' },
});
