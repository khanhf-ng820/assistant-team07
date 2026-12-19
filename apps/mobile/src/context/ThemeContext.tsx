import * as SecureStore from 'expo-secure-store';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { getComponentColors, getThemePalette, lightPalette, type ThemeMode, type ThemePalette } from '../theme';

export const THEME_MODE_STORAGE_KEY = 'carenta.ui.theme_mode.v1';

export interface ThemeStorage {
  getMode(): Promise<ThemeMode | null>;
  setMode(mode: ThemeMode): Promise<void>;
}

const defaultThemeStorage: ThemeStorage = {
  async getMode() {
    const value = await SecureStore.getItemAsync(THEME_MODE_STORAGE_KEY);
    if (value === 'light' || value === 'dark') {
      return value;
    }
    return null;
  },
  async setMode(mode: ThemeMode) {
    await SecureStore.setItemAsync(THEME_MODE_STORAGE_KEY, mode);
  },
};

export interface ThemeContextValue {
  mode: ThemeMode;
  isDark: boolean;
  palette: ThemePalette;
  setMode: (mode: ThemeMode) => void;
  toggleMode: () => void;
}

const FALLBACK_THEME_VALUE: ThemeContextValue = {
  mode: 'light',
  isDark: false,
  palette: lightPalette,
  setMode: () => {},
  toggleMode: () => {},
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

export interface ThemeProviderProps {
  children: React.ReactNode;
  initialMode?: ThemeMode;
  storage?: ThemeStorage;
}

/** Provides Light/Dark theme state, semantic palette tokens, and persistent storage. */
export function ThemeProvider({
  children,
  initialMode = 'light',
  storage = defaultThemeStorage,
}: ThemeProviderProps) {
  const [mode, setModeState] = useState<ThemeMode>(initialMode);
  const modeRef = useRef<ThemeMode>(initialMode);
  const hasUserOverrideRef = useRef(false);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    let cancelled = false;
    async function restorePersistedTheme() {
      try {
        const saved = await storage.getMode();
        if (!cancelled && !hasUserOverrideRef.current && (saved === 'light' || saved === 'dark')) {
          modeRef.current = saved;
          setModeState(saved);
        }
      } catch {
        // Keep current palette if storage read fails (e.g., Web/ephemeral tests).
      }
    }
    void restorePersistedTheme();
    return () => {
      cancelled = true;
    };
  }, [storage]);

  const persistMode = useCallback(
    (nextMode: ThemeMode) => {
      void storage.setMode(nextMode).catch(() => {
        // Keep UI responsive even if persistence fails.
      });
    },
    [storage]
  );

  const setMode = useCallback(
    (nextMode: ThemeMode) => {
      hasUserOverrideRef.current = true;
      modeRef.current = nextMode;
      setModeState(nextMode);
      persistMode(nextMode);
    },
    [persistMode]
  );

  const toggleMode = useCallback(() => {
    hasUserOverrideRef.current = true;
    const next: ThemeMode = modeRef.current === 'dark' ? 'light' : 'dark';
    modeRef.current = next;
    setModeState(next);
    persistMode(next);
  }, [persistMode]);

  const value = useMemo<ThemeContextValue>(() => {
    const palette = getThemePalette(mode);
    return {
      mode,
      isDark: mode === 'dark',
      palette,
      setMode,
      toggleMode,
    };
  }, [mode, setMode, toggleMode]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

/** Returns the active ThemeContext or null when rendered outside ThemeProvider. */
export function useOptionalThemeMode(): ThemeContextValue | null {
  return useContext(ThemeContext);
}

/** Returns the active ThemeContext, falling back safely to the Light palette outside ThemeProvider. */
export function useThemeMode(): ThemeContextValue {
  return useContext(ThemeContext) ?? FALLBACK_THEME_VALUE;
}

export type ComponentColors = ReturnType<typeof getComponentColors>;

export function useComponentColors() {
  const { palette } = useThemeMode();
  return useMemo(() => getComponentColors(palette), [palette]);
}

/** Memoizes a component StyleSheet factory against the active component colors. */
export function useThemedStyles<T>(makeStyles: (colors: ComponentColors) => T): T {
  const colors = useComponentColors();
  return useMemo(() => makeStyles(colors), [makeStyles, colors]);
}
