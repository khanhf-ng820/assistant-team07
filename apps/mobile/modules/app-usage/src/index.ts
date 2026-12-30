import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import type { SpendingCoachAppGroup, SpendingCoachAppUsage } from '../../../src/api/contracts';

interface NativeAppUsage {
  group: string;
  apps: string[];
  minutes: number;
  nightMinutes: number;
  opens: number;
}

interface CarentaAppUsageNativeModule {
  isAccessGranted(): Promise<boolean>;
  openAccessSettings(): Promise<boolean>;
  /** Time per group of apps; apps outside the groups never leave the native module. */
  getUsage(days: number): Promise<NativeAppUsage[]>;
}

const GROUPS: readonly SpendingCoachAppGroup[] = ['game', 'shopping', 'food_delivery', 'ride_hailing', 'video', 'wallet'];

/** Null on iOS and in Expo Go, where the native module does not exist. */
function nativeModule(): CarentaAppUsageNativeModule | null {
  return Platform.OS === 'android' ? requireOptionalNativeModule<CarentaAppUsageNativeModule>('CarentaAppUsage') : null;
}

export function isAppUsageAvailable(): boolean {
  return nativeModule() !== null;
}

export async function isAppUsageGranted(): Promise<boolean> {
  return (await nativeModule()?.isAccessGranted()) ?? false;
}

export async function openAppUsageSettings(): Promise<boolean> {
  return (await nativeModule()?.openAccessSettings()) ?? false;
}

export async function getAppUsage(days: number): Promise<SpendingCoachAppUsage[]> {
  const items = (await nativeModule()?.getUsage(days)) ?? [];
  return items.flatMap(({ group, apps, minutes, nightMinutes, opens }) => {
    const known = GROUPS.find((item) => item === group);
    return known ? [{ group: known, apps: apps.slice(0, 5), minutes, night_minutes: nightMinutes, opens }] : [];
  });
}
