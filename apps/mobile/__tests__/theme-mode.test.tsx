import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';
import { StyleSheet, Text } from 'react-native';
import TransactionsHistoryScreen from '../app/transactions';
import { Card } from '../src/components/Card';
import { ThemeToggleButton } from '../src/components/ThemeToggleButton';
import { GreetingHeader } from '../src/components/dashboard/GreetingHeader';
import { LedgerProvider } from '../src/context/LedgerContext';
import {
  ThemeProvider,
  useOptionalThemeMode,
  useThemeMode,
  useThemedStyles,
  type ThemeStorage,
} from '../src/context/ThemeContext';
import {
  colors,
  darkColors,
  darkPalette,
  getComponentColors,
  getThemePalette,
  lightPalette,
  theme,
  type ThemeMode,
} from '../src/theme';

jest.mock('expo-router', () => ({
  useRouter: () => ({
    back: jest.fn(),
    push: jest.fn(),
    replace: jest.fn(),
  }),
}));

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function resolveColorOver(color: string, backgroundHex: string): [number, number, number] {
  if (color.startsWith('#')) {
    return parseHex(color);
  }
  const match = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
  if (!match) {
    throw new Error(`Unsupported color format in contrast check: ${color}`);
  }
  const r = Number(match[1]);
  const g = Number(match[2]);
  const b = Number(match[3]);
  const alpha = match[4] !== undefined ? Number(match[4]) : 1;
  const [bgR, bgG, bgB] = parseHex(backgroundHex);
  return [
    Math.round(r * alpha + bgR * (1 - alpha)),
    Math.round(g * alpha + bgG * (1 - alpha)),
    Math.round(b * alpha + bgB * (1 - alpha)),
  ];
}

function getRelativeLuminance([r, g, b]: [number, number, number]): number {
  const linearize = (channel: number) => {
    const srgb = channel / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

function getContrastRatio(fg: string, bgHex: string, containerHex = bgHex): number {
  const resolvedBg = resolveColorOver(bgHex, containerHex);
  const bgLum = getRelativeLuminance(resolvedBg);
  const bgAsHex = `#${resolvedBg.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
  const fgLum = getRelativeLuminance(resolveColorOver(fg, bgAsHex));
  const brighter = Math.max(fgLum, bgLum);
  const darker = Math.min(fgLum, bgLum);
  return (brighter + 0.05) / (darker + 0.05);
}

function ThemeModeProbe() {
  const { mode } = useThemeMode();
  return <Text testID="theme-mode-probe">{mode}</Text>;
}

describe('Light & Dark Theme System (Issue #166)', () => {
  it('satisfies WCAG 2.1 AA contrast (>= 4.5:1) across both Light and Dark palettes', () => {
    for (const mode of ['light', 'dark'] as const) {
      const p = getThemePalette(mode);
      expect(getContrastRatio(p.text, p.background)).toBeGreaterThanOrEqual(4.5);
      expect(getContrastRatio(p.text, p.surfaceCard)).toBeGreaterThanOrEqual(4.5);
      expect(getContrastRatio(p.textSecondary, p.surfaceCard)).toBeGreaterThanOrEqual(4.5);
      expect(getContrastRatio(p.muted, p.surfaceCard)).toBeGreaterThanOrEqual(4.5);
      expect(getContrastRatio(p.muted, p.surfaceElevated)).toBeGreaterThanOrEqual(4.5);
      expect(getContrastRatio(p.primary, p.background)).toBeGreaterThanOrEqual(4.5);
      expect(getContrastRatio(p.primary, p.surfaceCard)).toBeGreaterThanOrEqual(4.5);
      expect(getContrastRatio(p.onPrimary, p.primary)).toBeGreaterThanOrEqual(4.5);
      expect(getContrastRatio(p.dangerText, p.surfaceCard)).toBeGreaterThanOrEqual(4.5);
      expect(getContrastRatio(p.dangerText, p.dangerSoft, p.surfaceCard)).toBeGreaterThanOrEqual(
        4.5
      );
      expect(getContrastRatio(p.successText, p.successSoft, p.surfaceCard)).toBeGreaterThanOrEqual(
        4.5
      );
      expect(getContrastRatio(p.savings, p.surfaceCard)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('defaults to light mode outside ThemeProvider without crashing', async () => {
    await render(<ThemeModeProbe />);
    expect(screen.getByTestId('theme-mode-probe')).toHaveTextContent('light');
  });

  it('toggles between Light and Dark Mode, persists preference, and updates core surfaces', async () => {
    let savedMode: ThemeMode | null = null;
    const storage: ThemeStorage = {
      getMode: jest.fn(async () => savedMode),
      setMode: jest.fn(async (nextMode: ThemeMode) => {
        savedMode = nextMode;
      }),
    };

    await render(
      <ThemeProvider storage={storage}>
        <LedgerProvider>
          <ThemeModeProbe />
          <GreetingHeader userName="Minh" />
          <Card testID="themed-surface-card" variant="outlined">
            <Text>Nội dung thẻ</Text>
          </Card>
          <TransactionsHistoryScreen />
        </LedgerProvider>
      </ThemeProvider>
    );

    expect(screen.getByTestId('theme-mode-probe')).toHaveTextContent('light');

    const toggle = screen.getByTestId('theme-toggle-button');
    expect(toggle.props.accessibilityRole).toBe('switch');
    expect(toggle.props.accessibilityState).toEqual({ checked: false });

    const flatToggle = StyleSheet.flatten(toggle.props.style);
    expect(flatToggle.minWidth).toBeGreaterThanOrEqual(48);
    expect(flatToggle.minHeight).toBeGreaterThanOrEqual(48);

    expect(StyleSheet.flatten(screen.getByTestId('greeting-balance-card').props.style).backgroundColor).toBe(
      lightPalette.surfaceCard
    );
    expect(StyleSheet.flatten(screen.getByTestId('themed-surface-card').props.style).backgroundColor).toBe(
      lightPalette.surfaceCard
    );
    expect(StyleSheet.flatten(screen.getByTestId('transactions-safe-area').props.style).backgroundColor).toBe(
      lightPalette.background
    );

    await fireEvent.press(toggle);

    expect(screen.getByTestId('theme-mode-probe')).toHaveTextContent('dark');
    expect(toggle.props.accessibilityState).toEqual({ checked: true });
    expect(savedMode).toBe('dark');
    expect(StyleSheet.flatten(screen.getByTestId('greeting-balance-card').props.style).backgroundColor).toBe(
      darkPalette.surfaceCard
    );
    expect(StyleSheet.flatten(screen.getByTestId('themed-surface-card').props.style).backgroundColor).toBe(
      darkPalette.surfaceCard
    );
    expect(StyleSheet.flatten(screen.getByTestId('transactions-safe-area').props.style).backgroundColor).toBe(
      darkPalette.background
    );
  });

  it('restores persisted dark mode on mount and supports row toggle back to light', async () => {
    let savedMode: ThemeMode | null = 'dark';
    const storage: ThemeStorage = {
      getMode: jest.fn(async () => savedMode),
      setMode: jest.fn(async (nextMode: ThemeMode) => {
        savedMode = nextMode;
      }),
    };

    await render(
      <ThemeProvider storage={storage}>
        <ThemeModeProbe />
        <ThemeToggleButton variant="row" testID="theme-toggle-row" />
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('theme-mode-probe')).toHaveTextContent('dark');
    });

    const rowToggle = screen.getByTestId('theme-toggle-row');
    expect(rowToggle.props.accessibilityRole).toBe('switch');
    expect(rowToggle.props.accessibilityState).toEqual({ checked: true });
    expect(screen.getByText('Đang bật giao diện tối')).toBeTruthy();

    await fireEvent.press(rowToggle);
    expect(screen.getByTestId('theme-mode-probe')).toHaveTextContent('light');
    expect(savedMode).toBe('light');
  });

  it('prevents stale async storage hydration from overwriting an earlier user toggle and handles storage errors', async () => {
    let resolvePendingRead: (value: ThemeMode | null) => void = () => {};
    const failingWriteStorage: ThemeStorage = {
      getMode: () =>
        new Promise((resolve) => {
          resolvePendingRead = resolve;
        }),
      setMode: jest.fn(async () => {
        throw new Error('SecureStore unavailable');
      }),
    };

    await render(
      <ThemeProvider storage={failingWriteStorage}>
        <ThemeModeProbe />
        <ThemeToggleButton />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('theme-toggle-button'));
    expect(screen.getByTestId('theme-mode-probe')).toHaveTextContent('dark');

    resolvePendingRead('light');
    await waitFor(() => {
      expect(screen.getByTestId('theme-mode-probe')).toHaveTextContent('dark');
    });
  });

  it('returns null from useOptionalThemeMode outside ThemeProvider and active mode inside', async () => {
    function OptionalProbe() {
      const ctx = useOptionalThemeMode();
      return <Text testID="optional-theme-probe">{ctx ? ctx.mode : 'missing'}</Text>;
    }

    await render(<OptionalProbe />);
    expect(screen.getByTestId('optional-theme-probe')).toHaveTextContent('missing');

    await render(
      <ThemeProvider initialMode="dark">
        <OptionalProbe />
      </ThemeProvider>
    );
    expect(screen.getByTestId('optional-theme-probe')).toHaveTextContent('dark');
  });

  it('persists toggleMode exactly once under React.StrictMode and exposes AA darkColors in theme', async () => {
    const storage: ThemeStorage = {
      getMode: jest.fn(async () => null),
      setMode: jest.fn(async () => {}),
    };

    expect(theme.darkColors).toBe(darkColors);
    expect(getContrastRatio(darkColors.muted, darkColors.surfaceElevated)).toBeGreaterThanOrEqual(4.5);

    await render(
      <React.StrictMode>
        <ThemeProvider storage={storage}>
          <ThemeModeProbe />
          <ThemeToggleButton />
        </ThemeProvider>
      </React.StrictMode>
    );

    await fireEvent.press(screen.getByTestId('theme-toggle-button'));
    expect(screen.getByTestId('theme-mode-probe')).toHaveTextContent('dark');
    expect(storage.setMode).toHaveBeenCalledTimes(1);
    expect(storage.setMode).toHaveBeenCalledWith('dark');
  });

  it('maps getComponentColors() accurately for light/dark modes and memoizes useThemedStyles', async () => {
    expect(getComponentColors(lightPalette)).toBe(colors);

    const mappedDark = getComponentColors(darkPalette);
    expect(mappedDark).not.toBe(colors);
    expect(mappedDark.background).toBe(darkPalette.background);
    expect(mappedDark.surface).toBe(darkPalette.surface);
    expect(mappedDark.surfaceAlt).toBe(darkPalette.surfaceAlt);
    expect(mappedDark.primary).toBe(darkPalette.primary);
    expect(mappedDark.danger).toBe(darkPalette.dangerText);
    expect(mappedDark.warningText).toBe(darkPalette.warningText);
    expect(mappedDark.successText).toBe(darkPalette.successText);
    expect(mappedDark.overlay).toBe(darkPalette.overlay);
    expect(mappedDark.accentPink).toBe(darkPalette.accentPink);
    expect(mappedDark.accentPurple).toBe(darkPalette.accentPurple);
    expect(getContrastRatio(mappedDark.text, mappedDark.background)).toBeGreaterThanOrEqual(4.5);
    expect(getContrastRatio(mappedDark.dangerText, mappedDark.surface)).toBeGreaterThanOrEqual(4.5);

    const styleRefs: { container: { backgroundColor: string } }[] = [];
    const makeProbeStyles = (c: ReturnType<typeof getComponentColors>) => ({
      container: { backgroundColor: c.background },
    });

    function StyleMemoProbe({ tick }: { tick: number }) {
      const styles = useThemedStyles(makeProbeStyles);
      styleRefs.push(styles);
      return <Text testID="memo-probe">{tick}</Text>;
    }

    const { rerender } = await render(
      <ThemeProvider initialMode="light" storage={{ getMode: async () => null, setMode: async () => {} }}>
        <StyleMemoProbe tick={1} />
      </ThemeProvider>
    );
    await rerender(
      <ThemeProvider initialMode="light" storage={{ getMode: async () => null, setMode: async () => {} }}>
        <StyleMemoProbe tick={2} />
      </ThemeProvider>
    );
    expect(styleRefs).toHaveLength(2);
    expect(styleRefs[0]).toBe(styleRefs[1]);
  });
});
