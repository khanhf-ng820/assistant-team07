import { Platform } from 'react-native';

export const fontFamilies = {
  // On iOS, 'System' uses SF Pro Display / Text natively.
  // On Android/Web, fallback gracefully to Inter / system sans-serif.
  heading: Platform.select({ ios: 'System', android: 'sans-serif', default: 'Inter' }),
  body: Platform.select({ ios: 'System', android: 'sans-serif', default: 'Inter' }),
  mono: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }),
};

export const colors = {
  // Canonical Brand & Core Tokens (Figma Design System)
  primary: '#0F766E', // Primary Teal
  primaryDark: '#115E59',
  primaryButton: '#0F766E',
  primaryLight: '#CCFBF1',
  primarySoft: '#E6F4F1',
  primaryTint: '#F0FDFA',
  blue: '#2563EB', // Blue Accent
  accentBlue: '#3B82F6',
  savings: '#F43F5E', // Piggy Coral Accent
  savingsTint: '#FFE4E6', // Coral Light Tint (PR #62)
  emerald: '#10B981', // Success Emerald
  amber: '#F59E0B', // Warning Amber
  warningSoft: '#FEF3C7', // Soft Amber Tint for accessible badge backgrounds
  danger: '#EF4444', // Danger Alert Red

  // Status Tints & Text (PR #72 / Calendar & Ledger)
  successLight: '#ECFDF5',
  successSoft: '#DCFCE7',
  successBorder: '#A7F3D0',
  successText: '#15803D',
  dangerLight: '#FEF2F2',
  dangerSoft: '#FEE2E2',
  dangerText: '#DC2626',
  warningLight: '#FFFBEB',
  warningBorder: '#FDE68A',
  warningText: '#B45309',
  infoSoft: '#DBEAFE',

  // Surfaces & Backgrounds
  background: '#F8FAFC',
  surface: '#FFFFFF',
  surfaceCard: '#FFFFFF',
  surfaceAlt: '#F1F5F9',
  surfaceSubtle: '#F1F5F9',

  // Typography & Borders
  text: '#0F172A',
  textSecondary: '#475569',
  muted: '#475569',
  subtle: '#94A3B8',
  border: '#E2E8F0',
  borderSubtle: '#F1F5F9',
  borderStrong: '#CBD5E1',

  // Interactive & Input Tokens (PR #72)
  pillBg: '#F1F5F9',
  pillActive: '#0F766E',
  keypadBg: '#FFFFFF',
  keypadBorder: '#E2E8F0',

  // Chart & Scanner Surface Tokens
  accentPink: '#DB2777',
  accentPurple: '#7C3AED',
  scannerViewfinder: '#1D2938',
  scannerShutterBorder: '#FFFFFF',
  scannerShutterFill: '#F5F8FA',
  scannerShutterIcon: '#182331',

  // Overlays & Shadows
  overlay: 'rgba(15, 23, 42, 0.65)',
  overlayBackdrop: 'rgba(15, 23, 42, 0.45)',
  overlayBackdropDark: 'rgba(15, 23, 42, 0.5)',
  shadow: '#0F172A',

  // Semantic & Backward-Compatibility Aliases
  coral: '#F43F5E', // Alias for savings
  success: '#10B981', // Alias for emerald
  warning: '#F59E0B', // Alias for amber
  error: '#EF4444', // Alias for danger
};

export const darkColors = {
  background: '#171819',
  surface: '#262729',
  surfaceElevated: '#303133',
  border: '#393B3D',
  accent: '#35D2A3',
  accentSoft: 'rgba(53, 210, 163, 0.14)',
  onAccent: '#10251F',
  text: '#FFFFFF',
  textSecondary: '#A7A9AD',
  muted: '#A7A9AD',
  danger: '#EF4444',
  dangerText: '#F87171',
  dangerSoft: 'rgba(239, 68, 68, 0.16)',
  amber: '#F59E0B',
  amberSoft: 'rgba(245, 158, 11, 0.16)',
  info: '#60A5FA',
  infoSoft: 'rgba(59, 130, 246, 0.16)',
  overlay: 'rgba(0, 0, 0, 0.7)',
} as const;

export type ThemeMode = 'light' | 'dark';

export interface ThemePalette {
  mode: ThemeMode;
  isDark: boolean;
  statusBarStyle: 'dark' | 'light';
  background: string;
  surface: string;
  surfaceCard: string;
  surfaceElevated: string;
  surfaceAlt: string;
  surfaceSubtle: string;
  text: string;
  textSecondary: string;
  muted: string;
  subtle: string;
  border: string;
  borderSubtle: string;
  borderStrong: string;
  primary: string;
  primaryDark: string;
  primaryLight: string;
  primarySoft: string;
  primaryTint: string;
  onPrimary: string;
  savings: string;
  savingsTint: string;
  successText: string;
  successSoft: string;
  danger: string;
  dangerText: string;
  dangerSoft: string;
  warningText: string;
  warningSoft: string;
  info: string;
  infoSoft: string;
  accentPink: string;
  accentPurple: string;
  heroGradient: readonly [string, string, string];
  heroSearchBg: string;
  heroSearchBorder: string;
  heroButtonBg: string;
  heroButtonBorder: string;
  heroActionBg: string;
  heroActionBorder: string;
  scannerBackground: string;
  scannerViewfinder: string;
  scannerShutterBorder: string;
  scannerShutterFill: string;
  scannerShutterIcon: string;
  shadow: string;
  overlay: string;
  overlayBackdrop: string;
}

export const lightPalette: ThemePalette = {
  mode: 'light',
  isDark: false,
  statusBarStyle: 'dark',
  background: colors.background,
  surface: colors.surface,
  surfaceCard: colors.surfaceCard,
  surfaceElevated: colors.surface,
  surfaceAlt: colors.surfaceAlt,
  surfaceSubtle: colors.surfaceSubtle,
  text: colors.text,
  textSecondary: colors.textSecondary,
  muted: colors.muted,
  subtle: colors.muted,
  border: colors.border,
  borderSubtle: colors.borderSubtle,
  borderStrong: colors.borderStrong,
  primary: colors.primary,
  primaryDark: colors.primaryDark,
  primaryLight: colors.primaryLight,
  primarySoft: colors.primarySoft,
  primaryTint: colors.primaryTint,
  onPrimary: colors.surface,
  savings: '#BE123C',
  savingsTint: colors.savingsTint,
  successText: colors.successText,
  successSoft: colors.successSoft,
  danger: colors.danger,
  dangerText: '#B91C1C',
  dangerSoft: colors.dangerSoft,
  warningText: colors.warningText,
  warningSoft: colors.warningSoft,
  info: colors.blue,
  infoSoft: colors.infoSoft,
  accentPink: colors.accentPink,
  accentPurple: colors.accentPurple,
  heroGradient: ['#D4F4E6', colors.background, colors.background],
  heroSearchBg: colors.surface,
  heroSearchBorder: colors.border,
  heroButtonBg: colors.surface,
  heroButtonBorder: colors.border,
  heroActionBg: colors.primaryTint,
  heroActionBorder: colors.primaryLight,
  scannerBackground: colors.background,
  scannerViewfinder: colors.scannerViewfinder,
  scannerShutterBorder: colors.scannerShutterBorder,
  scannerShutterFill: colors.scannerShutterFill,
  scannerShutterIcon: colors.scannerShutterIcon,
  shadow: '#0F172A',
  overlay: colors.overlay,
  overlayBackdrop: colors.overlayBackdrop,
};

export const darkPalette: ThemePalette = {
  mode: 'dark',
  isDark: true,
  statusBarStyle: 'light',
  background: darkColors.background,
  surface: darkColors.surface,
  surfaceCard: darkColors.surface,
  surfaceElevated: darkColors.surfaceElevated,
  surfaceAlt: darkColors.surfaceElevated,
  surfaceSubtle: darkColors.surfaceElevated,
  text: darkColors.text,
  textSecondary: darkColors.textSecondary,
  muted: darkColors.muted,
  subtle: darkColors.muted,
  border: darkColors.border,
  borderSubtle: darkColors.border,
  borderStrong: '#4B5563',
  primary: darkColors.accent,
  primaryDark: darkColors.accent,
  primaryLight: darkColors.border,
  primarySoft: darkColors.accentSoft,
  primaryTint: darkColors.accentSoft,
  onPrimary: darkColors.onAccent,
  savings: darkColors.accent,
  savingsTint: darkColors.accentSoft,
  successText: darkColors.accent,
  successSoft: darkColors.accentSoft,
  danger: darkColors.danger,
  dangerText: darkColors.dangerText,
  dangerSoft: darkColors.dangerSoft,
  warningText: '#FBBF24',
  warningSoft: darkColors.amberSoft,
  info: darkColors.info,
  infoSoft: darkColors.infoSoft,
  accentPink: '#F472B6',
  accentPurple: '#A78BFA',
  heroGradient: ['#215841', '#172B23', darkColors.background],
  heroSearchBg: 'rgba(255,255,255,0.07)',
  heroSearchBorder: '#467660',
  heroButtonBg: 'rgba(24,36,31,0.75)',
  heroButtonBorder: '#375D4C',
  heroActionBg: 'rgba(53,210,163,0.1)',
  heroActionBorder: '#396C58',
  scannerBackground: '#121A29',
  scannerViewfinder: colors.scannerViewfinder,
  scannerShutterBorder: colors.scannerShutterBorder,
  scannerShutterFill: colors.scannerShutterFill,
  scannerShutterIcon: colors.scannerShutterIcon,
  shadow: '#000000',
  overlay: 'rgba(0, 0, 0, 0.72)',
  overlayBackdrop: 'rgba(0, 0, 0, 0.56)',
};

/** Returns the semantic WCAG 2.1 AA theme palette for the requested mode. */
export function getThemePalette(mode: ThemeMode): ThemePalette {
  return mode === 'dark' ? darkPalette : lightPalette;
}

/** Semantic equivalents for legacy components that still consume the original color keys. */
export function getComponentColors(palette: ThemePalette): typeof colors {
  if (!palette.isDark) return colors;
  return {
    ...colors,
    primary: palette.primary,
    primaryDark: palette.primaryDark,
    primaryButton: palette.primary,
    primaryLight: palette.primaryLight,
    primarySoft: palette.primarySoft,
    primaryTint: palette.primaryTint,
    blue: palette.info,
    accentBlue: palette.info,
    savings: palette.savings,
    savingsTint: palette.savingsTint,
    coral: palette.savings,
    emerald: palette.successText,
    success: palette.successText,
    successText: palette.successText,
    successLight: palette.successSoft,
    successSoft: palette.successSoft,
    successBorder: palette.border,
    amber: palette.warningText,
    warning: palette.warningText,
    warningText: palette.warningText,
    warningSoft: palette.warningSoft,
    warningLight: palette.warningSoft,
    warningBorder: palette.border,
    danger: palette.dangerText,
    error: palette.dangerText,
    dangerText: palette.dangerText,
    dangerLight: palette.dangerSoft,
    dangerSoft: palette.dangerSoft,
    infoSoft: palette.infoSoft,
    accentPink: palette.accentPink,
    accentPurple: palette.accentPurple,
    scannerViewfinder: palette.scannerViewfinder,
    scannerShutterBorder: palette.scannerShutterBorder,
    scannerShutterFill: palette.scannerShutterFill,
    scannerShutterIcon: palette.scannerShutterIcon,
    background: palette.background,
    surface: palette.surface,
    surfaceCard: palette.surfaceCard,
    surfaceAlt: palette.surfaceAlt,
    surfaceSubtle: palette.surfaceSubtle,
    text: palette.text,
    textSecondary: palette.textSecondary,
    muted: palette.muted,
    subtle: palette.subtle,
    border: palette.border,
    borderSubtle: palette.borderSubtle,
    borderStrong: palette.borderStrong,
    pillBg: palette.surfaceAlt,
    pillActive: palette.primary,
    keypadBg: palette.surface,
    keypadBorder: palette.borderStrong,
    overlay: palette.overlay,
    overlayBackdrop: palette.overlayBackdrop,
    overlayBackdropDark: palette.overlayBackdrop,
    shadow: palette.shadow,
  };
}

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  xxxl: 48,
};

export const radius = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  full: 9999,
};

export const shadows = {
  sm: {
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 1,
  },
  md: {
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 6,
    elevation: 3,
  },
  lg: {
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.12,
    shadowRadius: 15,
    elevation: 6,
  },
  floating: {
    shadowColor: '#0F766E',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
    elevation: 8,
  },
};

export const typography = {
  amountHero: {
    fontSize: 36,
    fontWeight: '800' as const,
    letterSpacing: -0.5,
    fontFamily: fontFamilies.heading,
  },
  heroAmount: {
    fontSize: 32,
    fontWeight: '700' as const,
    lineHeight: 40,
    fontFamily: fontFamilies.heading,
  },
  amountDisplay: {
    fontSize: 28,
    fontWeight: '700' as const,
    fontFamily: fontFamilies.heading,
  },
  title: {
    fontSize: 24,
    fontWeight: '700' as const,
    lineHeight: 32,
    fontFamily: fontFamilies.heading,
  },
  heading: {
    fontSize: 18,
    fontWeight: '600' as const,
    lineHeight: 26,
    fontFamily: fontFamilies.heading,
  },
  subheading: {
    fontSize: 16,
    fontWeight: '600' as const,
    lineHeight: 24,
    fontFamily: fontFamilies.heading,
  },
  body: {
    fontSize: 14,
    fontWeight: '400' as const,
    lineHeight: 22,
    fontFamily: fontFamilies.body,
  },
  bodyBold: {
    fontSize: 14,
    fontWeight: '600' as const,
    lineHeight: 22,
    fontFamily: fontFamilies.body,
  },
  caption: {
    fontSize: 12,
    fontWeight: '400' as const,
    lineHeight: 18,
    fontFamily: fontFamilies.body,
  },
  captionBold: {
    fontSize: 12,
    fontWeight: '600' as const,
    lineHeight: 18,
    fontFamily: fontFamilies.body,
  },
};

// Backward-compatibility alias
export const type = typography;

export const theme = {
  colors,
  darkColors,
  spacing,
  radius,
  shadows,
  typography,
  type,
  fontFamilies,
};

export default theme;
