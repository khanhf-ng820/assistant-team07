import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { TransportRecommendRequest, TransportRecommendResponse } from '../api/contracts';
import { ApiError } from '../api/errors';
import { useAuth } from '../auth/AuthContext';
import {
  type LocationAdapter,
  type LocationLookupResult,
  createExpoLocationAdapter,
} from '../transport/locationAdapter';
import {
  type CommuterPreferences,
  DEFAULT_COMMUTER_PREFERENCES,
  type SavedPlace,
  type SavedPlaceInput,
  type TransportLocalStore,
  type UpsertResult,
  createSecureTransportLocalStore,
  removeSavedPlace,
  upsertSavedPlace,
} from '../transport/localStorage';

export interface TransportContextValue {
  readonly recommendation: TransportRecommendResponse | null;
  readonly isLoading: boolean;
  readonly error: string | null;
  readonly requestRecommendation: (
    payload: TransportRecommendRequest
  ) => Promise<TransportRecommendResponse>;
  readonly clearRecommendation: () => void;
  readonly savedPlaces: readonly SavedPlace[];
  readonly commuterPreferences: CommuterPreferences;
  readonly savePlace: (input: SavedPlaceInput, editingId: string | null) => UpsertResult;
  readonly deletePlace: (id: string) => void;
  readonly updateCommuterPreferences: (patch: Partial<CommuterPreferences>) => void;
  readonly fetchCurrentGpsOrigin: () => Promise<LocationLookupResult>;
}

const TransportContext = createContext<TransportContextValue | null>(null);

export interface TransportProviderProps {
  readonly children: React.ReactNode;
  readonly locationAdapter?: LocationAdapter;
  readonly localStore?: TransportLocalStore;
}

export function TransportProvider({
  children,
  locationAdapter,
  localStore,
}: TransportProviderProps) {
  const { apiClient } = useAuth();
  const [recommendation, setRecommendation] = useState<TransportRecommendResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedPlaces, setSavedPlaces] = useState<readonly SavedPlace[]>([]);
  const [commuterPreferences, setCommuterPreferences] = useState<CommuterPreferences>(
    DEFAULT_COMMUTER_PREFERENCES
  );
  const savedPlacesRef = useRef<readonly SavedPlace[]>([]);
  const commuterRef = useRef<CommuterPreferences>(DEFAULT_COMMUTER_PREFERENCES);
  const hasUserEditedPlacesRef = useRef(false);
  const hasUserEditedPrefsRef = useRef(false);

  const store = useMemo(
    () => localStore ?? createSecureTransportLocalStore(),
    [localStore]
  );
  const adapter = useMemo(
    () => locationAdapter ?? createExpoLocationAdapter(),
    [locationAdapter]
  );

  useEffect(() => {
    let cancelled = false;
    void Promise.all([store.loadSavedPlaces(), store.loadCommuterPreferences()]).then(
      ([places, prefs]) => {
        if (cancelled) return;
        if (!hasUserEditedPlacesRef.current) {
          savedPlacesRef.current = places;
          setSavedPlaces(places);
        }
        if (!hasUserEditedPrefsRef.current) {
          commuterRef.current = prefs;
          setCommuterPreferences(prefs);
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, [store]);

  const requestRecommendation = useCallback(
    async (payload: TransportRecommendRequest) => {
      setIsLoading(true);
      setError(null);
      try {
        const result = await apiClient.recommendTransport(payload);
        setRecommendation(result);
        return result;
      } catch (err) {
        const message =
          err instanceof ApiError
            ? err.userMessage
            : err instanceof Error
              ? err.message
              : 'Không thể tải gợi ý di chuyển lúc này.';
        setError(message);
        throw err;
      } finally {
        setIsLoading(false);
      }
    },
    [apiClient]
  );

  const clearRecommendation = useCallback(() => {
    setRecommendation(null);
    setError(null);
  }, []);

  const savePlace = useCallback<TransportContextValue['savePlace']>(
    (input, editingId) => {
      hasUserEditedPlacesRef.current = true;
      const result = upsertSavedPlace(savedPlacesRef.current, input, editingId);
      if (result.ok) {
        savedPlacesRef.current = result.places;
        setSavedPlaces(result.places);
        void store.saveSavedPlaces(result.places).catch(() => {});
      }
      return result;
    },
    [store]
  );

  const deletePlace = useCallback(
    (id: string) => {
      hasUserEditedPlacesRef.current = true;
      const next = removeSavedPlace(savedPlacesRef.current, id);
      savedPlacesRef.current = next;
      setSavedPlaces(next);
      void store.saveSavedPlaces(next).catch(() => {});
    },
    [store]
  );

  const updateCommuterPreferences = useCallback(
    (patch: Partial<CommuterPreferences>) => {
      hasUserEditedPrefsRef.current = true;
      const next = { ...commuterRef.current, ...patch };
      commuterRef.current = next;
      setCommuterPreferences(next);
      void store.saveCommuterPreferences(next).catch(() => {});
    },
    [store]
  );

  const fetchCurrentGpsOrigin = useCallback(() => adapter.getCurrentPosition(), [adapter]);

  const value = useMemo<TransportContextValue>(
    () => ({
      recommendation,
      isLoading,
      error,
      requestRecommendation,
      clearRecommendation,
      savedPlaces,
      commuterPreferences,
      savePlace,
      deletePlace,
      updateCommuterPreferences,
      fetchCurrentGpsOrigin,
    }),
    [
      recommendation,
      isLoading,
      error,
      requestRecommendation,
      clearRecommendation,
      savedPlaces,
      commuterPreferences,
      savePlace,
      deletePlace,
      updateCommuterPreferences,
      fetchCurrentGpsOrigin,
    ]
  );

  return <TransportContext.Provider value={value}>{children}</TransportContext.Provider>;
}

export function useTransport(): TransportContextValue {
  const ctx = useContext(TransportContext);
  if (!ctx) {
    throw new Error('useTransport must be used inside a TransportProvider');
  }
  return ctx;
}
