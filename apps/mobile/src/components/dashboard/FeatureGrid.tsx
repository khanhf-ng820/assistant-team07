import { StyleSheet, Text, View } from 'react-native';
import { type ComponentColors, useThemeMode, useThemedStyles } from '../../context/ThemeContext';
import { typography } from '../../theme';
import { AppIcon, type AppIconName } from '../AppIcon';
import { PressableScale } from '../PressableScale';

export type FeatureRoute =
  | '/calendar-detail' | '/reports' | '/transactions' | '/habits' | '/plans' | '/transport' | '/auto-capture' | '/coach';

interface Feature {
  readonly route: FeatureRoute;
  readonly icon: AppIconName;
  readonly label: string;
  readonly accessibilityLabel: string;
  readonly testID: string;
}

const GROUPS: readonly { readonly title: string; readonly features: readonly Feature[] }[] = [
  {
    title: 'Theo dõi',
    features: [
      { route: '/calendar-detail', icon: 'calendar', label: 'Lịch chi tiết', accessibilityLabel: 'Xem lịch chi tiết', testID: 'view-detailed-calendar-button' },
      { route: '/reports', icon: 'chart', label: 'Báo cáo AI', accessibilityLabel: 'Xem báo cáo và gợi ý AI', testID: 'view-reports-button' },
      { route: '/transactions', icon: 'history', label: 'Lịch sử', accessibilityLabel: 'Xem lịch sử giao dịch', testID: 'view-transactions-button' },
      { route: '/auto-capture', icon: 'bag', label: 'Đơn Shopee', accessibilityLabel: 'Tự động ghi nhận đơn Shopee', testID: 'auto-capture-settings-button' },
    ],
  },
  {
    title: 'Lên kế hoạch',
    features: [
      { route: '/habits', icon: 'repeat', label: 'Thói quen', accessibilityLabel: 'Thói quen', testID: 'view-habits-button' },
      { route: '/plans', icon: 'clock', label: 'Chi tương lai', accessibilityLabel: 'Chi tiêu tương lai', testID: 'view-plans-button' },
      { route: '/transport', icon: 'route', label: 'Tìm đường', accessibilityLabel: 'Tìm đường tiết kiệm', testID: 'home-transport-quick-action' },
      { route: '/coach', icon: 'bell', label: 'Quản lý AI', accessibilityLabel: 'Người quản lý chi tiêu AI', testID: 'view-coach-button' },
    ],
  },
];

/** All secondary features of the Thống kê tab in one card, grouped by what the student wants to do. */
export function FeatureGrid({ onOpen, badges = {} }: {
  onOpen: (route: FeatureRoute) => void; badges?: Partial<Record<FeatureRoute, number>>;
}) {
  const styles = useThemedStyles(makeStyles);
  const { palette } = useThemeMode();
  return (
    <View style={styles.card} testID="feature-grid">
      {GROUPS.map((group) => (
        <View key={group.title} style={styles.group}>
          <Text accessibilityRole="header" style={styles.groupTitle}>{group.title}</Text>
          <View style={styles.row}>
            {group.features.map((feature) => {
              const badge = badges[feature.route] ?? 0;
              return (
                <PressableScale
                  key={feature.route} testID={feature.testID} accessibilityRole="button"
                  accessibilityLabel={feature.accessibilityLabel}
                  accessibilityHint={badge > 0 ? `${badge} mục` : undefined}
                  onPress={() => onOpen(feature.route)} style={styles.tile}
                >
                  <View style={styles.iconBox}>
                    <AppIcon name={feature.icon} color={palette.primary} size={22} />
                    {badge > 0 ? <View style={styles.badge}><Text style={styles.badgeText}>{badge}</Text></View> : null}
                  </View>
                  <Text style={styles.label} numberOfLines={2}>{feature.label}</Text>
                </PressableScale>
              );
            })}
          </View>
        </View>
      ))}
    </View>
  );
}

const makeStyles = (colors: ComponentColors) =>
  StyleSheet.create({
    card: {
      marginHorizontal: 16, padding: 14, gap: 14, backgroundColor: colors.surface, borderRadius: 18,
      borderWidth: 1, borderColor: colors.border,
    },
    group: { gap: 10 },
    groupTitle: { ...typography.captionBold, color: colors.muted },
    row: { flexDirection: 'row' },
    tile: { width: '25%', minHeight: 76, alignItems: 'center', gap: 6 },
    iconBox: {
      width: 48, height: 48, borderRadius: 15, alignItems: 'center', justifyContent: 'center',
      backgroundColor: colors.primaryTint,
    },
    badge: {
      position: 'absolute', top: -5, right: -5, minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 5,
      backgroundColor: colors.primaryButton, alignItems: 'center', justifyContent: 'center',
      borderWidth: 2, borderColor: colors.surface,
    },
    badgeText: { ...typography.captionBold, fontSize: 10, lineHeight: 13, color: colors.background },
    label: { ...typography.caption, fontSize: 12, lineHeight: 16, color: colors.text, textAlign: 'center' },
  });
