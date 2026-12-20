import { Tabs, type BottomTabBarProps } from 'expo-router/js-tabs';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { AppIcon, type AppIconName } from '../../src/components/AppIcon';
import { CaptureChooser } from '../../src/components/CaptureChooser';
import { PressableScale } from '../../src/components/PressableScale';
import { useOptionalCapture } from '../../src/context/CaptureContext';
import { useThemeMode } from '../../src/context/ThemeContext';
import { radius, shadows, spacing, typography } from '../../src/theme';

function TemplateTabBar({ state, descriptors, emitter, navigateToTab, insets }: BottomTabBarProps) {
  const router = useRouter();
  const [captureOpen, setCaptureOpen] = useState(false);
  const capture = useOptionalCapture();
  const { palette } = useThemeMode();
  const isCaptureBusy = capture?.isCaptureBusy ?? false;

  const handleOpenChooser = () => {
    if (isCaptureBusy || captureOpen) return;
    setCaptureOpen(true);
  };

  const renderTab = (name: string, icon: AppIconName) => {
    const index = state.routes.findIndex((route) => route.name === name);
    const route = state.routes[index];
    if (!route) return null;
    const isSelected = state.index === index;
    const color = isSelected ? palette.primary : palette.muted;
    const label = descriptors[route.key]?.options?.title ?? route.name;

    return (
      <PressableScale
        key={route.key}
        accessibilityRole="tab"
        accessibilityLabel={label}
        accessibilityState={{ selected: isSelected }}
        style={styles.tab}
        activeScale={0.94}
        onPress={() => {
          const event = emitter.emit({
            type: 'tabPress',
            target: route.key,
            canPreventDefault: true,
          });
          if (!isSelected && !event.defaultPrevented) {
            navigateToTab(route.key);
          }
        }}
      >
        <AppIcon name={icon} color={color} size={22} />
        <Text style={[styles.tabText, { color }]}>{label}</Text>
      </PressableScale>
    );
  };

  return (
    <>
      <View
        style={[
          styles.bar,
          {
            backgroundColor: palette.background,
            paddingBottom: Math.max(insets.bottom, 6),
          },
        ]}
        accessibilityElementsHidden={captureOpen}
        importantForAccessibility={captureOpen ? 'no-hide-descendants' : 'auto'}
      >
        <View pointerEvents="none" style={[styles.barSurface, { backgroundColor: palette.surface, borderTopColor: palette.border }]} />
        <View pointerEvents="box-none" style={styles.plusRow}>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Thêm giao dịch"
            accessibilityState={{ disabled: isCaptureBusy }}
            disabled={isCaptureBusy}
            activeScale={0.92}
            style={({ pressed }) => [
              styles.plus,
              shadows.floating,
              { backgroundColor: palette.primary, shadowColor: palette.shadow },
              isCaptureBusy && styles.plusDisabled,
              pressed && !isCaptureBusy && styles.plusPressed,
            ]}
            onPress={handleOpenChooser}
          >
            <Text style={[styles.plusText, { color: palette.onPrimary }]}>+</Text>
          </PressableScale>
        </View>
        <View style={styles.tabRow}>
          <View style={styles.tabSlot}>
            {renderTab('index', 'menu')}
          </View>
          <View style={styles.tabSlot}>
            {renderTab('stats', 'chart')}
          </View>
          <View style={styles.tabSlot}>
            {renderTab('savings', 'piggy')}
          </View>
        </View>
      </View>

      <CaptureChooser
        visible={captureOpen}
        onClose={() => setCaptureOpen(false)}
        onSelectOcr={capture ? undefined : () => router.push('/capture/ocr')}
      />
    </>
  );
}

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{ headerShown: false }}
      tabBar={(props) => <TemplateTabBar {...props} />}
    >
      <Tabs.Screen name="index" options={{ title: 'Menu' }} />
      <Tabs.Screen name="stats" options={{ title: 'Thống kê' }} />
      <Tabs.Screen name="savings" options={{ title: 'Tiết kiệm' }} />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  bar: {
    paddingHorizontal: spacing.md,
  },
  barSurface: {
    position: 'absolute',
    top: 23,
    right: 0,
    bottom: 0,
    left: 0,
    borderTopWidth: 1,
  },
  tabRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  tabSlot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tab: {
    width: '100%',
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.xs,
    gap: 2,
  },
  tabText: {
    ...typography.captionBold,
    fontSize: 11,
    lineHeight: 14,
    textAlign: 'center',
  },
  plusRow: {
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  plus: {
    width: 52,
    height: 52,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  plusDisabled: {
    opacity: 0.5,
  },
  plusPressed: {
    opacity: 0.9,
  },
  plusText: {
    fontSize: 32,
    lineHeight: 36,
    fontWeight: '400',
    marginTop: -2,
  },
});
