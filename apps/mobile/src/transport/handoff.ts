import * as Linking from 'expo-linking';
import { Platform } from 'react-native';
import type { TransportOption, TransportPoint } from '../api/contracts';
import { type AiExpenseDraft, todayInVietnamIso } from '../types/aiDraft';

export interface LinkingAdapter {
  readonly openURL: (url: string) => Promise<void>;
}

export function createDefaultLinkingAdapter(): LinkingAdapter {
  return {
    openURL: async (url: string) => {
      await Linking.openURL(url);
    },
  };
}

export type TransitDirectionsMode = 'walk' | 'bus' | 'metro';

export function buildGoogleMapsDirectionsUrl(
  origin: TransportPoint,
  destination: TransportPoint,
  mode: TransitDirectionsMode
): string {
  const travelmode = mode === 'walk' ? 'walking' : 'transit';
  return (
    `https://www.google.com/maps/dir/?api=1` +
    `&origin=${origin.lat},${origin.lng}` +
    `&destination=${destination.lat},${destination.lng}` +
    `&travelmode=${travelmode}`
  );
}

export interface HandoffLaunchResult {
  readonly ok: boolean;
  readonly targetUrl: string;
  readonly usedStoreFallback: boolean;
}

export async function openGoogleMapsDirections(
  origin: TransportPoint,
  destination: TransportPoint,
  mode: TransitDirectionsMode,
  adapter: LinkingAdapter = createDefaultLinkingAdapter()
): Promise<HandoffLaunchResult> {
  const targetUrl = buildGoogleMapsDirectionsUrl(origin, destination, mode);
  try {
    await adapter.openURL(targetUrl);
    return { ok: true, targetUrl, usedStoreFallback: false };
  } catch {
    return { ok: false, targetUrl, usedStoreFallback: false };
  }
}

interface RideHailAppSpec {
  readonly schemes: readonly string[];
  readonly iosStoreUrl: string;
  readonly androidStoreUrl: string;
}

const RIDE_HAIL_APPS: Record<'grab' | 'be' | 'xanh_sm', RideHailAppSpec> = {
  grab: {
    schemes: ['grab://open'],
    iosStoreUrl: 'https://apps.apple.com/app/id647268330',
    androidStoreUrl: 'https://play.google.com/store/apps/details?id=com.grabtaxi.passenger',
  },
  be: {
    schemes: ['be://', 'begroup://'],
    iosStoreUrl: 'https://apps.apple.com/app/id1438996600',
    androidStoreUrl: 'https://play.google.com/store/apps/details?id=xyz.be.customer',
  },
  xanh_sm: {
    schemes: ['xanhsm://'],
    iosStoreUrl: 'https://apps.apple.com/app/id6444385703',
    androidStoreUrl: 'https://play.google.com/store/apps/details?id=com.gsm.customer',
  },
};

function resolveRideHailSpec(option: Pick<TransportOption, 'id' | 'provider'>): RideHailAppSpec | null {
  const idLower = option.id.toLowerCase();
  const providerLower = option.provider.toLowerCase();
  if (idLower.includes('grab') || providerLower.includes('grab')) {
    return RIDE_HAIL_APPS.grab;
  }
  if (idLower.includes('xanh') || providerLower.includes('xanh')) {
    return RIDE_HAIL_APPS.xanh_sm;
  }
  if (idLower.startsWith('be') || providerLower === 'be' || providerLower.includes('bebike')) {
    return RIDE_HAIL_APPS.be;
  }
  return null;
}

/**
 * Launches the ride-hail app directly via try/catch (without canOpenURL so it
 * stays Expo Go-safe), falling back to the platform app store when unavailable.
 */
export async function launchRideHailOption(
  option: Pick<TransportOption, 'id' | 'provider'>,
  adapter: LinkingAdapter = createDefaultLinkingAdapter(),
  platform: string = Platform.OS
): Promise<HandoffLaunchResult> {
  const spec = resolveRideHailSpec(option);
  if (!spec) {
    return { ok: false, targetUrl: '', usedStoreFallback: false };
  }

  for (const schemeUrl of spec.schemes) {
    try {
      await adapter.openURL(schemeUrl);
      return { ok: true, targetUrl: schemeUrl, usedStoreFallback: false };
    } catch {
      // Try next scheme or store fallback
    }
  }

  const storeUrl = platform === 'ios' ? spec.iosStoreUrl : spec.androidStoreUrl;
  try {
    await adapter.openURL(storeUrl);
    return { ok: true, targetUrl: storeUrl, usedStoreFallback: true };
  } catch {
    return { ok: false, targetUrl: storeUrl, usedStoreFallback: true };
  }
}

/**
 * Builds a pre-filled explicit-confirmation draft for a transport option
 * without writing any transaction or mutating Safe-to-Spend.
 */
export function buildTransportExpenseDraft(
  option: TransportOption,
  options: { draftId?: string; date?: string } = {}
): AiExpenseDraft {
  const amount = option.fare.min_vnd > 0 ? option.fare.min_vnd : null;
  const note = option.mode === 'ride_hail' ? option.title : `Vé ${option.title}`;

  return {
    draftId: options.draftId ?? `draft-transport-${option.id}-${Date.now()}`,
    source: 'transport',
    amount,
    categoryId: 'transport',
    merchant: option.provider || option.title,
    note,
    date: options.date ?? todayInVietnamIso(),
    time: null,
    uncertainFields: [],
    hasLowConfidence: false,
  };
}
