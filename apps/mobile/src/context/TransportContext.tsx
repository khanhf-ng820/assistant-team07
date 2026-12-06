import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import type { TransportRecommendRequest, TransportRecommendResponse } from '../api/contracts';
import { ApiError } from '../api/errors';
import { useAuth } from '../auth/AuthContext';

export interface TransportContextValue {
  readonly recommendation: TransportRecommendResponse | null;
  readonly isLoading: boolean;
  readonly error: string | null;
  readonly requestRecommendation: (
    payload: TransportRecommendRequest
  ) => Promise<TransportRecommendResponse>;
  readonly clearRecommendation: () => void;
}

const TransportContext = createContext<TransportContextValue | null>(null);

export function TransportProvider({ children }: { readonly children: React.ReactNode }) {
  const { apiClient } = useAuth();
  const [recommendation, setRecommendation] = useState<TransportRecommendResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  const value = useMemo<TransportContextValue>(
    () => ({
      recommendation,
      isLoading,
      error,
      requestRecommendation,
      clearRecommendation,
    }),
    [recommendation, isLoading, error, requestRecommendation, clearRecommendation]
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
