import * as SecureStore from 'expo-secure-store';

export const MAX_SAVED_PLACES = 5;

const SAVED_PLACES_KEY = 'carenta.transport.savedPlaces.v1';
const COMMUTER_PREFS_KEY = 'carenta.transport.commuterPrefs.v1';

export interface SavedPlace {
  readonly id: string;
  readonly label: string;
  readonly lat: number;
  readonly lng: number;
}

export type SavedPlaceInput = Omit<SavedPlace, 'id'>;

export interface CommuterPreferences {
  readonly isStudent: boolean;
  readonly hasBusMonthlyPass: boolean;
  readonly hasMetroMonthlyPass: boolean;
}

export const DEFAULT_COMMUTER_PREFERENCES: CommuterPreferences = {
  isStudent: true,
  hasBusMonthlyPass: false,
  hasMetroMonthlyPass: false,
};

export interface TransportLocalStore {
  readonly loadSavedPlaces: () => Promise<SavedPlace[]>;
  readonly saveSavedPlaces: (places: readonly SavedPlace[]) => Promise<void>;
  readonly loadCommuterPreferences: () => Promise<CommuterPreferences>;
  readonly saveCommuterPreferences: (prefs: CommuterPreferences) => Promise<void>;
}

function isSavedPlace(value: unknown): value is SavedPlace {
  if (!value || typeof value !== 'object') return false;
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.id === 'string' &&
    obj.id.length > 0 &&
    typeof obj.label === 'string' &&
    typeof obj.lat === 'number' &&
    Number.isFinite(obj.lat) &&
    typeof obj.lng === 'number' &&
    Number.isFinite(obj.lng)
  );
}

function nextPlaceId(places: readonly SavedPlace[]): string {
  let max = 0;
  for (const place of places) {
    const match = /^place-(\d+)$/.exec(place.id);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `place-${max + 1}`;
}

export type UpsertResult =
  | { readonly ok: true; readonly places: SavedPlace[] }
  | { readonly ok: false; readonly reason: 'limit_reached' | 'empty_label' };

/** Adds a new place (when `editingId` is null) or updates an existing one. */
export function upsertSavedPlace(
  places: readonly SavedPlace[],
  input: SavedPlaceInput,
  editingId: string | null
): UpsertResult {
  const label = input.label.trim();
  if (!label) {
    return { ok: false, reason: 'empty_label' };
  }
  if (editingId) {
    return {
      ok: true,
      places: places.map((p) =>
        p.id === editingId ? { ...p, label, lat: input.lat, lng: input.lng } : p
      ),
    };
  }
  if (places.length >= MAX_SAVED_PLACES) {
    return { ok: false, reason: 'limit_reached' };
  }
  return {
    ok: true,
    places: [...places, { id: nextPlaceId(places), label, lat: input.lat, lng: input.lng }],
  };
}

export function removeSavedPlace(places: readonly SavedPlace[], id: string): SavedPlace[] {
  return places.filter((p) => p.id !== id);
}

/** Device-local persistence only: no Supabase migration, works in Local Dev Mode. */
export function createSecureTransportLocalStore(): TransportLocalStore {
  return {
    async loadSavedPlaces() {
      try {
        const raw = await SecureStore.getItemAsync(SAVED_PLACES_KEY);
        if (!raw) return [];
        const parsed: unknown = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.filter(isSavedPlace).slice(0, MAX_SAVED_PLACES);
      } catch {
        return [];
      }
    },
    async saveSavedPlaces(places) {
      await SecureStore.setItemAsync(SAVED_PLACES_KEY, JSON.stringify(places));
    },
    async loadCommuterPreferences() {
      try {
        const raw = await SecureStore.getItemAsync(COMMUTER_PREFS_KEY);
        if (!raw) return DEFAULT_COMMUTER_PREFERENCES;
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        return {
          isStudent:
            typeof parsed.isStudent === 'boolean'
              ? parsed.isStudent
              : DEFAULT_COMMUTER_PREFERENCES.isStudent,
          hasBusMonthlyPass:
            typeof parsed.hasBusMonthlyPass === 'boolean'
              ? parsed.hasBusMonthlyPass
              : DEFAULT_COMMUTER_PREFERENCES.hasBusMonthlyPass,
          hasMetroMonthlyPass:
            typeof parsed.hasMetroMonthlyPass === 'boolean'
              ? parsed.hasMetroMonthlyPass
              : DEFAULT_COMMUTER_PREFERENCES.hasMetroMonthlyPass,
        };
      } catch {
        return DEFAULT_COMMUTER_PREFERENCES;
      }
    },
    async saveCommuterPreferences(prefs) {
      await SecureStore.setItemAsync(COMMUTER_PREFS_KEY, JSON.stringify(prefs));
    },
  };
}
