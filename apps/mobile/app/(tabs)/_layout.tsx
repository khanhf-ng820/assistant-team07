import { Tabs, type BottomTabBarProps } from 'expo-router/js-tabs';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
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

  // Identify routes dynamically
  const statsIndex = state.routes.findIndex((r) => r.name === 'index');
  const savingsIndex = state.routes.findIndex((r) => r.name === 'savings');
  const resolvedStatsIndex = statsIndex >= 0 ? statsIndex : 0;
  const resolvedSavingsIndex = savingsIndex >= 0 ? savingsIndex : 1;

  const statsRoute = state.routes[resolvedStatsIndex];
  const savingsRoute = state.routes[resolvedSavingsIndex];

  const renderTab = (route: typeof statsRoute, index: number) => {
    if (!route) return null;
    const isSelected = state.index === index;
    const color = isSelected
      ? route.name === 'savings'
        ? palette.savings
        : palette.primary
      : palette.muted;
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
        <Text style={[styles.tabIcon, { color }]}>
          {route.name === 'savings' ? '🐷' : '📊'}
        </Text>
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
            backgroundColor: palette.surface,
            borderTopColor: palette.border,
            shadowColor: palette.shadow,
            paddingBottom: Math.max(insets.bottom, 8),
          },
        ]}
        accessibilityElementsHidden={captureOpen}
        importantForAccessibility={captureOpen ? 'no-hide-descendants' : 'auto'}
      >
        {/* Slot 1: Thống kê */}
        <View style={styles.tabSlot}>
          {renderTab(statsRoute, resolvedStatsIndex)}
        </View>

        {/* Slot 2: Floating 56x56 + Button raised 12px */}
        <View style={styles.plusSlot}>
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

        {/* Slot 3: Tiết kiệm */}
        <View style={styles.tabSlot}>
          {renderTab(savingsRoute, resolvedSavingsIndex)}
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
      <Tabs.Screen name="index" options={{ title: 'Thống kê' }} />
      <Tabs.Screen name="savings" options={{ title: 'Tiết kiệm' }} />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  bar: {
    height: 84, // Fixed reference bar height 84 including safe area per docs/carenta-implementation-plan.md §4
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    paddingHorizontal: spacing.md,
    ...shadows.md,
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
  tabIcon: {
    fontSize: 18,
  },
  tabText: {
    ...typography.captionBold,
    textAlign: 'center',
  },
  plusSlot: {
    width: 72,
    alignItems: 'center',
    justifyContent: 'center',
  },
  plus: {
    width: 56,
    height: 56,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    transform: [{ translateY: -12 }],
  },
  plusDisabled: {
    opacity: 0.5,
  },
  plusPressed: {
    opacity: 0.9,
    transform: [{ translateY: -10 }],
  },
  plusText: {
    fontSize: 32,
    lineHeight: 36,
    fontWeight: '400',
    marginTop: -2,
  },
});
