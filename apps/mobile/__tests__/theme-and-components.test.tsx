import React from 'react';
import { Text, StyleSheet, View } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppIcon, CATEGORY_ICONS } from '../src/components/AppIcon';
import { Button } from '../src/components/Button';
import { Card } from '../src/components/Card';
import { CaptureChooser } from '../src/components/CaptureChooser';
import { Header } from '../src/components/Header';
import { PiggyIllustration, PiggyMascot } from '../src/components/PiggyIllustration';
import { PressableScale } from '../src/components/PressableScale';
import { Toast } from '../src/components/Toast';
import { selectCaptureChooserOption } from './helpers/captureChooser';
import { ThemeProvider, type ThemeStorage } from '../src/context/ThemeContext';
import { colors, darkPalette, radius, shadows, spacing, theme, typography } from '../src/theme';
import { CATEGORIES, type CategoryId } from '../src/types/transaction';

const noopThemeStorage: ThemeStorage = {
  getMode: async () => null,
  setMode: async () => {},
};

describe('Theme and Figma Design Tokens', () => {
  it('defines all required Figma color tokens', () => {
    expect(colors.primary).toBe('#0F766E');
    expect(colors.blue).toBe('#2563EB');
    expect(colors.savings).toBe('#F43F5E');
    expect(colors.savingsTint).toBe('#FFE4E6');
    expect(colors.coral).toBe('#F43F5E');
    expect(colors.warning).toBe('#F59E0B');
    expect(colors.warningSoft).toBe('#FEF3C7');
    expect(colors.danger).toBe('#EF4444');
    expect(colors.background).toBe('#F8FAFC');
    expect(colors.surfaceCard).toBe('#FFFFFF');
  });

  it('exports complete spacing, radius, shadows, and typography structures', () => {
    expect(spacing.md).toBe(12);
    expect(spacing.lg).toBe(16);
    expect(radius.xl).toBe(24);
    expect(shadows.floating).toBeDefined();
    expect(typography.heroAmount).toBeDefined();
    expect(typography.title).toBeDefined();
    expect(typography.heading).toBeDefined();
    expect(theme.colors).toBe(colors);
  });
});

describe('Card Component', () => {
  it('renders content correctly with variant styling', async () => {
    await render(
      <Card testID="test-card" variant="outlined" padding="md">
        <Text>Card Content</Text>
      </Card>
    );
    expect(screen.getByText('Card Content')).toBeDefined();
    expect(screen.getByTestId('test-card')).toBeDefined();
  });

  it('triggers onPress when pressable', async () => {
    const onPress = jest.fn();
    await render(
      <Card onPress={onPress} accessibilityLabel="Clickable card">
        <Text>Clickable</Text>
      </Card>
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Clickable card' }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

describe('Button Component', () => {
  it('renders button with title and triggers onPress', async () => {
    const onPress = jest.fn();
    await render(<Button title="Xác nhận" onPress={onPress} variant="primary" />);
    const btn = screen.getByRole('button', { name: 'Xác nhận' });
    expect(btn).toBeEnabled();
    await fireEvent.press(btn);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('shows loading indicator and prevents click when loading', async () => {
    const onPress = jest.fn();
    await render(<Button title="Đang lưu" loading onPress={onPress} testID="submit-btn" />);
    const btn = screen.getByTestId('submit-btn');
    await fireEvent.press(btn);
    expect(onPress).not.toHaveBeenCalled();
    expect(screen.getByTestId('submit-btn-loading')).toBeDefined();
  });

  it('is disabled when disabled prop is true', async () => {
    const onPress = jest.fn();
    await render(<Button title="Vô hiệu" disabled onPress={onPress} />);
    const btn = screen.getByRole('button', { name: 'Vô hiệu' });
    expect(btn).toBeDisabled();
    await fireEvent.press(btn);
    expect(onPress).not.toHaveBeenCalled();
  });

  it('allows button labels to shrink and center-wrap inside narrow dark-mode flex columns', async () => {
    await render(
      <ThemeProvider initialMode="dark" storage={noopThemeStorage}>
        <Button title="Sao chép địa chỉ" variant="primary" style={{ flex: 1, minWidth: 0 }} />
      </ThemeProvider>
    );
    const label = screen.getByText('Sao chép địa chỉ');
    expect(StyleSheet.flatten(label.props.style)).toMatchObject({
      flexShrink: 1,
      textAlign: 'center',
      color: darkPalette.onPrimary,
    });
  });
});

describe('Header Component', () => {
  it('renders title, subtitle, and triggers onBack', async () => {
    const onBack = jest.fn();
    await render(
      <Header
        title="Quản lý chi tiêu"
        subtitle="Tháng 11/2026"
        onBack={onBack}
        backAccessibilityLabel="Trở về"
      />
    );
    expect(screen.getByRole('header')).toHaveTextContent('Quản lý chi tiêu');
    expect(screen.getByText('Tháng 11/2026')).toBeDefined();
    await fireEvent.press(screen.getByRole('button', { name: 'Trở về' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

describe('Toast Component', () => {
  it('renders message when visible and triggers onDismiss with accessible close target', async () => {
    const onDismiss = jest.fn();
    await render(
      <Toast
        visible
        message="Giao dịch đã lưu thành công"
        type="success"
        onDismiss={onDismiss}
      />
    );
    expect(screen.getByText('Giao dịch đã lưu thành công')).toBeDefined();
    const closeBtn = screen.getByRole('button', { name: 'Đóng thông báo' });
    expect(closeBtn).toBeDefined();
    await fireEvent.press(closeBtn);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('renders nothing when not visible', async () => {
    await render(<Toast visible={false} message="Ẩn" />);
    expect(screen.queryByText('Ẩn')).toBeNull();
  });

  it('auto-dismisses exactly at duration boundary (not at 1999ms, triggers at 2000ms)', async () => {
    jest.useFakeTimers();
    try {
      const onDismiss = jest.fn();
      await render(
        <Toast
          visible
          message="Tự biến mất"
          duration={2000}
          onDismiss={onDismiss}
        />
      );
      await act(async () => {
        jest.advanceTimersByTime(1999);
      });
      expect(onDismiss).not.toHaveBeenCalled();
      await act(async () => {
        jest.advanceTimersByTime(1);
      });
      expect(onDismiss).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('cleans up timer when hidden via visible={false} before expiry', async () => {
    jest.useFakeTimers();
    try {
      const onDismiss = jest.fn();
      const { rerender } = await render(
        <Toast
          visible
          message="Ẩn sớm"
          duration={2000}
          onDismiss={onDismiss}
        />
      );
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
      await rerender(
        <Toast
          visible={false}
          message="Ẩn sớm"
          duration={2000}
          onDismiss={onDismiss}
        />
      );
      await act(async () => {
        jest.advanceTimersByTime(2000);
      });
      expect(onDismiss).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('cleans up timer on unmount before expiry', async () => {
    jest.useFakeTimers();
    try {
      const onDismiss = jest.fn();
      const { unmount } = await render(
        <Toast
          visible
          message="Hủy mount"
          duration={2000}
          onDismiss={onDismiss}
        />
      );
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
      await unmount();
      await act(async () => {
        jest.advanceTimersByTime(2000);
      });
      expect(onDismiss).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not auto-dismiss when duration is 0', async () => {
    jest.useFakeTimers();
    try {
      const onDismiss = jest.fn();
      await render(
        <Toast
          visible
          message="Không tự tắt"
          duration={0}
          onDismiss={onDismiss}
        />
      );
      await act(async () => {
        jest.advanceTimersByTime(5000);
      });
      expect(onDismiss).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('CaptureChooser Integration', () => {
  it('activates manual entry option when onSelectManual is provided', async () => {
    const onClose = jest.fn();
    const onSelectManual = jest.fn();
    await render(
      <CaptureChooser
        visible
        onClose={onClose}
        onSelectManual={onSelectManual}
      />
    );
    expect(screen.getByText('Ghi tiền vào hoặc tiền ra.')).toBeDefined();
    const manualBtn = screen.getByRole('button', { name: 'Nhập thủ công' });
    expect(manualBtn).toBeEnabled();
    await selectCaptureChooserOption(manualBtn);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSelectManual).toHaveBeenCalledTimes(1);
  });

  it('invokes onSelectMethod with union id even without onSelectManual', async () => {
    const onClose = jest.fn();
    const onSelectMethod = jest.fn();
    await render(
      <CaptureChooser
        visible
        onClose={onClose}
        onSelectMethod={onSelectMethod}
      />
    );
    const manualBtn = screen.getByRole('button', { name: 'Nhập thủ công' });
    expect(manualBtn).toBeEnabled();
    await selectCaptureChooserOption(manualBtn);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSelectMethod).toHaveBeenCalledWith('manual');
  });

  it('dismisses when tapping the backdrop outside the sheet and lets the sheet scroll', async () => {
    const onClose = jest.fn();
    await render(<CaptureChooser visible onClose={onClose} />);
    const sheet = screen.getByTestId('capture-sheet');
    // A view that claims the touch blocks the list around it on Android, except on its buttons.
    expect(sheet.props.onStartShouldSetResponder).toBeUndefined();
    await fireEvent.press(screen.getByTestId('capture-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('PressableScale Component', () => {
  it('handles pressIn/pressOut spring feedback, callback styles, and disabled state', async () => {
    const onPress = jest.fn();
    const onPressIn = jest.fn();
    const onPressOut = jest.fn();

    await render(
      <PressableScale
        testID="pressable-scale-btn"
        onPress={onPress}
        onPressIn={onPressIn}
        onPressOut={onPressOut}
        style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })}
      >
        <Text>Nhấn thử</Text>
      </PressableScale>
    );

    const btn = screen.getByTestId('pressable-scale-btn');
    await fireEvent(btn, 'pressIn');
    const pressedStyle = StyleSheet.flatten(btn.props.style);
    const readAnim = (val: unknown): number => {
      if (typeof val === 'number') return val;
      if (typeof val === 'object' && val !== null && '__getValue' in val) {
        return (val as { __getValue: () => number }).__getValue();
      }
      return Number(val);
    };
    // Caller opacity (0.5) must be composed with opacityAnim rather than overwritten
    expect(readAnim(pressedStyle?.opacity)).toBeCloseTo(0.5, 1);

    await fireEvent(btn, 'pressOut');
    await fireEvent.press(btn);
    expect(onPressIn).toHaveBeenCalledTimes(1);
    expect(onPressOut).toHaveBeenCalledTimes(1);
    expect(onPress).toHaveBeenCalledTimes(1);

    const disabledPress = jest.fn();
    await render(
      <PressableScale testID="pressable-scale-disabled" disabled onPress={disabledPress}>
        <Text>Bị khóa</Text>
      </PressableScale>
    );
    await fireEvent.press(screen.getByTestId('pressable-scale-disabled'));
    expect(disabledPress).not.toHaveBeenCalled();

    // Button forwards width/flex/height layout props to Animated.View wrapper and fills inner Pressable height while keeping 48dp minimum
    await render(<Button title="Chia đều" style={{ flex: 1, width: '50%' }} testID="flex-btn" />);
    const flexBtn = screen.getByTestId('flex-btn');
    expect(StyleSheet.flatten(flexBtn.parent?.props.style)).toMatchObject({ flex: 1, width: '50%' });
    expect(StyleSheet.flatten(flexBtn.props.style)).toMatchObject({
      width: '100%',
      flexGrow: 1,
      minHeight: 48,
    });

    await render(
      <View style={{ height: 140 }}>
        <Button title="Cao" style={{ height: 80 }} testID="tall-btn" />
      </View>
    );
    const tallBtn = screen.getByTestId('tall-btn');
    expect(StyleSheet.flatten(tallBtn.parent?.props.style)).toMatchObject({ height: 80 });
    expect(StyleSheet.flatten(tallBtn.props.style)).toMatchObject({
      flexGrow: 1,
      minHeight: 48,
    });

    // PressableScale composes animated scale with caller transforms (enabled & disabled)
    await render(
      <PressableScale
        testID="transformed-pressable"
        style={{ transform: [{ translateY: -18 }] }}
      >
        <Text>Add</Text>
      </PressableScale>
    );
    const transformed = screen.getByTestId('transformed-pressable');
    const resolvedTransform = StyleSheet.flatten(transformed.props.style)?.transform;
    expect(resolvedTransform).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ translateY: -18 }),
        expect.objectContaining({ scale: expect.anything() }),
      ])
    );
  });

  it('resets scale and opacity animations back to 1 when disabled becomes true mid-press', async () => {
    const { rerender } = await render(
      <PressableScale
        testID="mid-press-scale"
        style={({ pressed }) => ({ borderWidth: pressed ? 2 : 1 })}
      >
        {({ pressed }) => <Text testID="mid-press-label">{pressed ? 'Pressed' : 'Idle'}</Text>}
      </PressableScale>
    );

    const node = screen.getByTestId('mid-press-scale');
    await fireEvent(node, 'pressIn');
    expect(screen.getByTestId('mid-press-label')).toHaveTextContent('Pressed');

    // Flip disabled=true without firing pressOut: pressed callback resets and animated style is cleared
    await rerender(
      <PressableScale
        testID="mid-press-scale"
        disabled
        style={({ pressed }) => ({ borderWidth: pressed ? 2 : 1 })}
      >
        {({ pressed }) => <Text testID="mid-press-label">{pressed ? 'Pressed' : 'Idle'}</Text>}
      </PressableScale>
    );

    expect(screen.getByTestId('mid-press-label')).toHaveTextContent('Idle');
    expect(StyleSheet.flatten(screen.getByTestId('mid-press-scale').props.style)).toMatchObject({
      borderWidth: 1,
    });

    // Re-enabling keeps scale=1 and opacity=1 instead of staying stuck shrunk/dimmed
    await rerender(
      <PressableScale
        testID="mid-press-scale"
        disabled={false}
        style={({ pressed }) => ({ borderWidth: pressed ? 2 : 1 })}
      >
        {({ pressed }) => <Text testID="mid-press-label">{pressed ? 'Pressed' : 'Idle'}</Text>}
      </PressableScale>
    );

    const reenabledStyle = StyleSheet.flatten(screen.getByTestId('mid-press-scale').props.style);
    const readAnimNumber = (val: unknown): unknown =>
      typeof val === 'object' && val !== null && '__getValue' in val
        ? (val as { __getValue: () => number }).__getValue()
        : val;
    expect(readAnimNumber(reenabledStyle?.opacity)).toBe(1);
    const scaleEntry = (reenabledStyle?.transform as { scale?: unknown }[])?.find(
      (entry) => entry.scale !== undefined
    );
    expect(readAnimNumber(scaleEntry?.scale)).toBe(1);
  });
});

describe('AppIcon & PiggyIllustration Components', () => {
  it('maps every transaction category in CATEGORY_ICONS and renders AppIcon with default and zero boundary size', async () => {
    const categoryIds = Object.keys(CATEGORIES) as CategoryId[];
    expect(Object.keys(CATEGORY_ICONS).sort()).toEqual([...categoryIds].sort());

    await render(
      <View>
        {categoryIds.map((id) => (
          <AppIcon key={id} name={CATEGORY_ICONS[id]} color={colors.primary} />
        ))}
        <AppIcon name="spark" color={colors.text} size={0} />
      </View>
    );
  });

  it('renders PiggyIllustration and PiggyMascot with default and custom dimensions hidden from accessibility', async () => {
    const { toJSON } = await render(
      <View>
        <PiggyIllustration />
        <PiggyIllustration width={160} height={110} />
        <PiggyMascot />
        <PiggyMascot size={56} />
      </View>
    );
    const tree = JSON.stringify(toJSON());
    expect(tree).toContain('"width":118');
    expect(tree).toContain('"width":160');
    expect(tree).toContain('"width":42');
    expect(tree).toContain('"width":56');
    expect(tree).toContain('"accessibilityElementsHidden":true');
  });
});
