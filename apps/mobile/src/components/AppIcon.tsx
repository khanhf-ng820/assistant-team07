import { StyleSheet, type StyleProp, type TextStyle } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import type { CategoryId } from '../types/transaction';

const paths = {
  chart: 'M4 20V11h3v9M10 20V4h3v16M16 20v-6h3v6M3 20h18',
  menu: 'M4 6h16M4 12h16M4 18h16',
  piggy: 'M5 9a7 7 0 0 1 6-3h3l3-2v4l3 2h2v5h-3a6 6 0 0 1-2 2v3h-3v-2H9l-1 2H5v-4a6 6 0 0 1-2-4H1M15 10h.01M8 7h4',
  flame: 'M12 3c1 4 6 6 6 11a6 6 0 0 1-12 0c0-2 1-4 2-5 0 2 1 3 2 3 1-3 0-6 2-9Z',
  refresh: 'M20 11a8 8 0 1 0-2 6M20 4v7h-7',
  search: 'M15 15l5 5M16.5 10.5a6 6 0 1 1-12 0 6 6 0 0 1 12 0Z',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-2 7-2 9h16c0-2-2-2-2-9ZM10 20h4',
  user: 'M4 20v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2M16 6a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  wallet: 'M4 6h15a2 2 0 0 1 2 2v12H4a2 2 0 0 1-2-2V7a3 3 0 0 1 3-3h13M21 11h-6a2 2 0 0 0 0 4h6M15 13h.01',
  scan: 'M3 8V4h4M17 4h4v4M21 16v4h-4M7 20H3v-4M7 10h10M7 14h6',
  image: 'M4 4h16v16H4ZM8 8h.01M5 17l5-5 3 3 2-2 5 5',
  camera: 'M3 7h5l2-3h4l2 3h5v13H3ZM16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  mic: 'M9 4a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0ZM5 10v1a7 7 0 0 0 14 0v-1M12 18v3M8 21h8',
  edit: 'M12 5H4v15h16v-8M14 5l4 4M7 16l4-1L21 5l-4-4L7 11Z',
  bike: 'M5 17a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM19 17a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM5 20l4-9h5l5 9M8 20h5l-4-9M14 11l2-3h3',
  eye: 'M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  eyeOff: 'M3 3l18 18M10 6c7-1 12 6 12 6s-1 2-4 4M7 7c-3 2-5 5-5 5s4 6 10 6c1 0 2 0 3-1M10 10a3 3 0 0 0 4 4',
  chevronRight: 'M9 5l7 7-7 7',
  chevronLeft: 'M15 5l-7 7 7 7',
  check: 'M4 12l5 5L20 6',
  spark: 'M12 2l2.5 6.5L21 11l-6.5 2.5L12 20l-2.5-6.5L3 11l6.5-2.5ZM20 3v4M18 5h4',
  coffee: 'M4 6h13v8a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4ZM17 8h2a3 3 0 0 1 0 6h-2M2 21h18',
  fork: 'M4 3v6a3 3 0 0 0 6 0V3M7 3v18M16 3c-3 3-3 8 2 10V3h2v18M18 13h2',
  game: 'M7 8h10c3 0 4 3 5 7l-2 3-4-3H8l-4 3-2-3c1-4 2-7 5-7ZM7 10v4M5 12h4M16 11h.01M19 13h.01',
  calendar: 'M4 5h16v16H4ZM8 2v6M16 2v6M4 10h16M8 14h2M14 14h2M8 17h2',
  cash: 'M3 6h18v12H3ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM6 9h.01M18 15h.01',
  target: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0ZM12 12h.01',
  book: 'M4 4h7a3 3 0 0 1 3 3v14a4 4 0 0 0-4-3H4ZM14 7a3 3 0 0 1 3-3h3v14h-3a4 4 0 0 0-3 3',
  bag: 'M4 7h16l1 14H3ZM8 8V5a4 4 0 0 1 8 0v3',
  receipt: 'M5 3l3 2 4-2 4 2 3-2v18l-3-2-4 2-4-2-3 2ZM9 9h6M9 13h6M9 17h3',
  close: 'M6 6l12 12M18 6L6 18',
  plus: 'M12 5v14M5 12h14',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3 2',
  repeat: 'M17 3l4 4-4 4M21 7H8a5 5 0 0 0-5 5M7 21l-4-4 4-4M3 17h13a5 5 0 0 0 5-5',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6',
  pause: 'M8 5v14M16 5v14',
  play: 'M7 4l13 8-13 8Z',
  route: 'M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM9 18h6a4 4 0 0 0 0-8H9a4 4 0 0 1 0-8h3',
  chevronDown: 'M5 9l7 7 7-7',
  store: 'M4 10v11h16V10M3 10l2-6h14l2 6ZM10 21v-6h4v6',
  moon: 'M20 14A8.5 8.5 0 0 1 10 4a8.5 8.5 0 1 0 10 10Z',
  sun: 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2',
  alert: 'M12 3L2 20h20ZM12 10v4M12 17h.01',
  history: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2',
} as const;

export type AppIconName = keyof typeof paths;

export const CATEGORY_ICONS: Record<CategoryId, AppIconName> = {
  food: 'fork',
  transport: 'bike',
  shopping: 'bag',
  bills: 'receipt',
  education: 'book',
  entertainment: 'game',
  other: 'wallet',
};

export function AppIcon({ name, color, size = 22 }: { name: AppIconName; color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" accessibilityElementsHidden importantForAccessibility="no">
      <Path d={paths[name]} fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

/** An icon that takes its colour and size from the text style next to it. */
export function StyledIcon({ name, style }: { name: AppIconName; style: StyleProp<TextStyle> }) {
  const { color, fontSize } = StyleSheet.flatten(style) ?? {};
  return <AppIcon name={name} color={typeof color === 'string' ? color : '#64748B'} size={fontSize ?? 20} />;
}
