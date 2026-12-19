import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { type } from '../../theme';
import { useComponentColors } from '../../context/ThemeContext';
import { PressableScale } from '../PressableScale';

interface VirtualNumpadProps {
  onDigitPress: (digit: string) => void;
  onTripleZeroPress: () => void;
  onDeletePress: () => void;
}

export function VirtualNumpad({
  onDigitPress,
  onTripleZeroPress,
  onDeletePress,
}: VirtualNumpadProps) {
  const colors = useComponentColors();
  const styles = makeStyles(colors);
  const numpadRows = [
    ['1', '2', '3'],
    ['4', '5', '6'],
    ['7', '8', '9'],
    ['000', '0', 'delete'],
  ];

  return (
    <View style={styles.container} testID="virtual-numpad">
      {numpadRows.map((row, rowIndex) => (
        <View key={`row-${rowIndex}`} style={styles.row}>
          {row.map((key) => {
            if (key === 'delete') {
              return (
                <PressableScale
                  key="key-delete"
                  accessibilityRole="button"
                  accessibilityLabel="Xóa số cuối"
                  onPress={onDeletePress}
                  activeScale={0.93}
                  style={({ pressed }) => [styles.keyButton, pressed && styles.keyPressed]}
                  testID="numpad-key-delete"
                >
                  <Text style={styles.deleteIcon}>⌫</Text>
                </PressableScale>
              );
            }

            if (key === '000') {
              return (
                <PressableScale
                  key="key-000"
                  accessibilityRole="button"
                  accessibilityLabel="Ba số không"
                  onPress={onTripleZeroPress}
                  activeScale={0.93}
                  style={({ pressed }) => [styles.keyButton, pressed && styles.keyPressed]}
                  testID="numpad-key-000"
                >
                  <Text style={styles.keyText}>000</Text>
                </PressableScale>
              );
            }

            return (
              <PressableScale
                key={`key-${key}`}
                accessibilityRole="button"
                accessibilityLabel={`Phím số ${key}`}
                onPress={() => onDigitPress(key)}
                activeScale={0.93}
                style={({ pressed }) => [styles.keyButton, pressed && styles.keyPressed]}
                testID={`numpad-key-${key}`}
              >
                <Text style={styles.keyText}>{key}</Text>
              </PressableScale>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const makeStyles = (colors: ReturnType<typeof useComponentColors>) => StyleSheet.create({
  container: {
    gap: 6,
    paddingVertical: 8,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  keyButton: {
    flex: 1,
    height: 48,
    backgroundColor: colors.keypadBg,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: colors.keypadBorder,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: colors.shadow,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.03,
    shadowRadius: 3,
    elevation: 1,
  },
  keyPressed: {
    backgroundColor: colors.surfaceSubtle,
    transform: [{ scale: 0.98 }],
  },
  keyText: {
    ...type.heading,
    fontSize: 19,
    fontWeight: '700',
    color: colors.text,
  },
  deleteIcon: {
    fontSize: 20,
    fontWeight: '700',
    color: colors.text,
  },
});
