import * as Location from 'expo-location';

export type LocationLookupResult =
  | { readonly status: 'granted'; readonly lat: number; readonly lng: number }
  | { readonly status: 'denied' }
  | { readonly status: 'unavailable' };

export interface LocationAdapter {
  readonly getCurrentPosition: () => Promise<LocationLookupResult>;
}

/** Wraps expo-location so denied permission or failures degrade to manual search. */
export function createExpoLocationAdapter(): LocationAdapter {
  return {
    async getCurrentPosition(): Promise<LocationLookupResult> {
      try {
        const permission = await Location.requestForegroundPermissionsAsync();
        if (permission.status !== 'granted') {
          return { status: 'denied' };
        }
        const position = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
        const { latitude, longitude } = position.coords;
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
          return { status: 'unavailable' };
        }
        return { status: 'granted', lat: latitude, lng: longitude };
      } catch {
        return { status: 'unavailable' };
      }
    },
  };
}
