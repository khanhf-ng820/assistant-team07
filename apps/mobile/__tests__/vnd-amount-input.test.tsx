import React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import { VndAmountInput } from '../src/components/VndAmountInput';
import { ThemeProvider } from '../src/context/ThemeContext';
import {
  DEFAULT_MAX_VND_INPUT_DIGITS,
  MAX_VALIDATION_VND_INPUT_DIGITS,
  appendTripleZero,
  canAppendTripleZero,
  formatVndInput,
  sanitizeVndInputDigits,
} from '../src/format';
import { darkPalette, getComponentColors, lightPalette, radius } from '../src/theme';

describe('VND input format helpers', () => {
  it('defaults max digits to 9 (999.999.999) and defines 13-digit validation max', () => {
    expect(DEFAULT_MAX_VND_INPUT_DIGITS).toBe(9);
    expect(MAX_VALIDATION_VND_INPUT_DIGITS).toBe(13);
  });

  describe('sanitizeVndInputDigits', () => {
    it('strips non-digit characters including dots, commas, spaces, and currency symbol', () => {
      expect(sanitizeVndInputDigits('1.250.000 ₫')).toBe('1250000');
      expect(sanitizeVndInputDigits('1,250,000')).toBe('1250000');
      expect(sanitizeVndInputDigits('abc 45.000đ')).toBe('45000');
    });

    it('returns empty string when no digits remain', () => {
      expect(sanitizeVndInputDigits('')).toBe('');
      expect(sanitizeVndInputDigits('... , ₫')).toBe('');
    });

    it('preserves a single zero and strips leading zeros before non-zero digits', () => {
      expect(sanitizeVndInputDigits('0')).toBe('0');
      expect(sanitizeVndInputDigits('000')).toBe('0');
      expect(sanitizeVndInputDigits('05')).toBe('5');
      expect(sanitizeVndInputDigits('00120')).toBe('120');
    });

    it('caps digits at maxDigits (default 9, customizable e.g. 13)', () => {
      expect(sanitizeVndInputDigits('123456789012')).toBe('123456789');
      expect(sanitizeVndInputDigits('1000000000001', 13)).toBe('1000000000001');
      expect(sanitizeVndInputDigits('12345678901234', 13)).toBe('1234567890123');
    });
  });

  describe('formatVndInput', () => {
    it('formats sanitized digits with dot thousand separators', () => {
      expect(formatVndInput('')).toBe('');
      expect(formatVndInput('0')).toBe('0');
      expect(formatVndInput('999')).toBe('999');
      expect(formatVndInput('1000')).toBe('1.000');
      expect(formatVndInput('1,250,000 ₫')).toBe('1.250.000');
      expect(formatVndInput('999999999999')).toBe('999.999.999');
      expect(formatVndInput('1000000000001', 13)).toBe('1.000.000.000.001');
    });
  });

  describe('canAppendTripleZero', () => {
    it('returns false for empty, zero, or when appending 3 digits exceeds maxDigits', () => {
      expect(canAppendTripleZero('')).toBe(false);
      expect(canAppendTripleZero('0')).toBe(false);
      expect(canAppendTripleZero('000')).toBe(false);
      expect(canAppendTripleZero('123456')).toBe(true);
      expect(canAppendTripleZero('1234567')).toBe(false);
      expect(canAppendTripleZero('1.234.567')).toBe(false);
      expect(canAppendTripleZero('1000000000', 13)).toBe(true);
      expect(canAppendTripleZero('10000000000', 13)).toBe(false);
    });
  });

  describe('appendTripleZero', () => {
    it('appends three zeros and formats with dots when allowed', () => {
      expect(appendTripleZero('5')).toBe('5.000');
      expect(appendTripleZero('45')).toBe('45.000');
      expect(appendTripleZero('1.250')).toBe('1.250.000');
      expect(appendTripleZero('123456')).toBe('123.456.000');
    });

    it('is a no-op returning formatted value when empty, zero, or near cap', () => {
      expect(appendTripleZero('')).toBe('');
      expect(appendTripleZero('0')).toBe('0');
      expect(appendTripleZero('1234567')).toBe('1.234.567');
      expect(appendTripleZero('1.234.567')).toBe('1.234.567');
    });
  });
});

describe('VndAmountInput', () => {
  it('displays formatted dots for unformatted initial values and leaves maxLength undefined', async () => {
    const screen = await render(
      <VndAmountInput
        testID="amount-input"
        accessibilityLabel="Số tiền"
        value="4500000"
        onChangeText={jest.fn()}
      />
    );
    const input = screen.getByTestId('amount-input');
    expect(input.props.value).toBe('4.500.000');
    expect(input.props.keyboardType).toBe('number-pad');
    expect(input.props.maxLength).toBeUndefined();
  });

  it('emits dot-formatted text on change and strips pasted punctuation', async () => {
    const onChangeText = jest.fn();
    const screen = await render(
      <VndAmountInput
        testID="amount-input"
        value=""
        onChangeText={onChangeText}
      />
    );
    await fireEvent.changeText(screen.getByTestId('amount-input'), '1,250,000 ₫');
    expect(onChangeText).toHaveBeenCalledWith('1.250.000');
  });

  it('appends 000 when inline button is pressed and disables it at empty, zero, or near cap', async () => {
    const onChangeText = jest.fn();
    const screen = await render(
      <VndAmountInput
        testID="amount-input"
        value=""
        onChangeText={onChangeText}
      />
    );
    expect(screen.getByTestId('amount-input-000')).toBeDisabled();

    await screen.rerender(
      <VndAmountInput testID="amount-input" value="0" onChangeText={onChangeText} />
    );
    expect(screen.getByTestId('amount-input-000')).toBeDisabled();

    await screen.rerender(
      <VndAmountInput testID="amount-input" value="45" onChangeText={onChangeText} />
    );
    const button = screen.getByTestId('amount-input-000');
    expect(button).toBeEnabled();
    await fireEvent.press(button);
    expect(onChangeText).toHaveBeenCalledWith('45.000');

    await screen.rerender(
      <VndAmountInput testID="amount-input" value="1234567" onChangeText={onChangeText} />
    );
    expect(screen.getByTestId('amount-input-000')).toBeDisabled();
  });

  it('supports custom maxDigits (e.g. 13) for validation-bounded fields', async () => {
    const onChangeText = jest.fn();
    const screen = await render(
      <VndAmountInput
        testID="amount-input"
        value="1000000000"
        maxDigits={13}
        onChangeText={onChangeText}
      />
    );
    expect(screen.getByTestId('amount-input').props.value).toBe('1.000.000.000');
    await fireEvent.press(screen.getByTestId('amount-input-000'));
    expect(onChangeText).toHaveBeenCalledWith('1.000.000.000.000');
  });

  it('hides the 000 button when editable is false', async () => {
    const screen = await render(
      <VndAmountInput
        testID="amount-input"
        value="50000"
        editable={false}
        onChangeText={jest.fn()}
      />
    );
    expect(screen.queryByTestId('amount-input-000')).toBeNull();
  });

  it('uses dark and light theme tokens for the pill 000 button and keeps caller style on TextInput', async () => {
    const darkColors = getComponentColors(darkPalette);
    const lightColors = getComponentColors(lightPalette);
    const customInputStyle = { backgroundColor: '#112233', borderColor: '#445566', color: '#ffffff' };
    const screen = await render(
      <ThemeProvider initialMode="dark">
        <VndAmountInput
          testID="amount-input"
          value="50"
          style={customInputStyle}
          onChangeText={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(StyleSheet.flatten(screen.getByTestId('amount-input').props.style)).toMatchObject(
      customInputStyle
    );
    expect(StyleSheet.flatten(screen.getByTestId('amount-input-000').props.style)).toMatchObject({
      backgroundColor: darkColors.surfaceSubtle,
      borderColor: darkColors.border,
      borderRadius: radius.full,
      minHeight: 48,
      minWidth: 48,
    });

    await screen.rerender(
      <ThemeProvider key="light" initialMode="light">
        <VndAmountInput
          testID="amount-input"
          value="50"
          style={customInputStyle}
          onChangeText={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(StyleSheet.flatten(screen.getByTestId('amount-input-000').props.style)).toMatchObject({
      backgroundColor: lightColors.surfaceSubtle,
      borderColor: lightColors.border,
      borderRadius: radius.full,
      minHeight: 48,
      minWidth: 48,
    });
  });
});
