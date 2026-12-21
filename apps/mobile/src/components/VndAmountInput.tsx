import React from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextStyle,
} from 'react-native';
import {
  type ComponentColors,
  useComponentColors,
  useThemedStyles,
} from '../context/ThemeContext';
import {
  DEFAULT_MAX_VND_INPUT_DIGITS,
  appendTripleZero,
  canAppendTripleZero,
  formatVndInput,
} from '../format';
import { radius, spacing, typography } from '../theme';

export interface VndAmountInputProps {
  value: string;
  onChangeText: (formatted: string) => void;
  placeholder?: string;
  placeholderTextColor?: string;
  editable?: boolean;
  maxDigits?: number;
  testID?: string;
  accessibilityLabel?: string;
  style?: StyleProp<TextStyle>;
}

/**
 * VND integer money input that formats with dot thousand separators,
 * strips pasted punctuation, keeps the native number-pad keyboard, and
 * provides an inline "000" quick-fill button.
 */
export function VndAmountInput({
  value,
  onChangeText,
  placeholder,
  placeholderTextColor,
  editable = true,
  maxDigits = DEFAULT_MAX_VND_INPUT_DIGITS,
  testID,
  accessibilityLabel,
  style,
}: VndAmountInputProps) {
  const colors = useComponentColors();
  const styles = useThemedStyles(makeStyles);
  const formattedValue = formatVndInput(value, maxDigits);
  const tripleZeroEnabled = editable && canAppendTripleZero(value, maxDigits);
  const resolvedTripleZeroTestID = testID ? `${testID}-000` : undefined;

  return (
    <View style={styles.row}>
      <TextInput
        testID={testID}
        accessibilityLabel={accessibilityLabel}
        keyboardType="number-pad"
        value={formattedValue}
        onChangeText={(next) => onChangeText(formatVndInput(next, maxDigits))}
        editable={editable}
        placeholder={placeholder}
        placeholderTextColor={placeholderTextColor ?? colors.muted}
        style={[styles.input, style]}
      />
      {editable ? (
        <Pressable
          testID={resolvedTripleZeroTestID}
          accessibilityRole="button"
          accessibilityLabel="Thêm ba số không"
          accessibilityState={{ disabled: !tripleZeroEnabled }}
          disabled={!tripleZeroEnabled}
          onPress={() => onChangeText(appendTripleZero(value, maxDigits))}
          style={({ pressed }) => [
            styles.tripleZeroButton,
            !tripleZeroEnabled && styles.tripleZeroDisabled,
            pressed && tripleZeroEnabled && styles.tripleZeroPressed,
          ]}
        >
          <Text
            style={[
              styles.tripleZeroText,
              !tripleZeroEnabled && styles.tripleZeroTextDisabled,
            ]}
          >
            000
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: ComponentColors) =>
  StyleSheet.create({
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
    },
    input: {
      flex: 1,
      minHeight: 48,
    },
    tripleZeroButton: {
      minHeight: 48,
      minWidth: 48,
      paddingHorizontal: spacing.md,
      borderRadius: radius.full,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surfaceSubtle,
      alignItems: 'center',
      justifyContent: 'center',
    },
    tripleZeroDisabled: {
      opacity: 0.4,
    },
    tripleZeroPressed: {
      opacity: 0.75,
    },
    tripleZeroText: {
      ...typography.captionBold,
      color: colors.text,
    },
    tripleZeroTextDisabled: {
      color: colors.muted,
    },
  });
