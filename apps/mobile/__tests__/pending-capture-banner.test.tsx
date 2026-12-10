import { fireEvent, render, waitFor } from '@testing-library/react-native';
import React from 'react';
import type { PendingCaptureListResponse } from '../src/api/contracts';
import { AuthProvider } from '../src/auth/AuthContext';
import { PendingCaptureBanner } from '../src/components/ingest/PendingCaptureBanner';
import type { CarentaApiClient, CarentaRuntime } from '../src/runtime/carentaRuntime';

function createMockRuntime(
  overrides: Partial<CarentaApiClient>
): CarentaRuntime {
  const apiClient = overrides as unknown as CarentaApiClient;
  const snapshot = {
    status: 'authenticated' as const,
    student: {
      id: 'student-a',
      email: 'student-a@hcmus.edu.vn',
      role: 'authenticated',
    },
    error: null,
    isApiConfigured: true,
    canRetryRestore: false,
  };
  return {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    restore: async () => {},
    signIn: async () => {},
    signOut: async () => {},
    apiClient,
  };
}

describe('PendingCaptureBanner (#147)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders compact banner with count and total amount when unreviewed captures exist', async () => {
    const listPendingCaptures = jest.fn(
      async (): Promise<PendingCaptureListResponse> => ({
        items: [],
        total_count: 2,
        total_amount: 255000,
      })
    );
    const runtime = createMockRuntime({ listPendingCaptures });

    const { getByTestId } = await render(
      <AuthProvider runtime={runtime}>
        <PendingCaptureBanner />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('pending-capture-banner')).toBeTruthy();
    });
    expect(getByTestId('pending-capture-banner-count')).toHaveTextContent('2 đơn Shopee chờ duyệt');
    expect(getByTestId('pending-capture-banner-amount')).toHaveTextContent(/255\.000/);
  });

  it('hides banner when there are zero unreviewed captures', async () => {
    const listPendingCaptures = jest.fn(
      async (): Promise<PendingCaptureListResponse> => ({
        items: [],
        total_count: 0,
        total_amount: 0,
      })
    );
    const runtime = createMockRuntime({ listPendingCaptures });

    const { queryByTestId } = await render(
      <AuthProvider runtime={runtime}>
        <PendingCaptureBanner />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(listPendingCaptures).toHaveBeenCalledTimes(1);
    });
    expect(queryByTestId('pending-capture-banner')).toBeNull();
  });

  it('surfaces a compact retryable error state when listPendingCaptures fails and recovers on retry', async () => {
    const listPendingCaptures = jest
      .fn<Promise<PendingCaptureListResponse>, []>()
      .mockRejectedValueOnce(new Error('Mất kết nối tạm thời'))
      .mockResolvedValueOnce({
        items: [],
        total_count: 1,
        total_amount: 120000,
      });
    const runtime = createMockRuntime({ listPendingCaptures });

    const { getByTestId, queryByTestId } = await render(
      <AuthProvider runtime={runtime}>
        <PendingCaptureBanner />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('pending-capture-banner-error')).toBeTruthy();
    });
    expect(getByTestId('pending-capture-banner-error')).toHaveTextContent(/Mất kết nối tạm thời/);

    fireEvent.press(getByTestId('pending-capture-banner-retry'));

    await waitFor(() => {
      expect(getByTestId('pending-capture-banner')).toBeTruthy();
    });
    expect(queryByTestId('pending-capture-banner-error')).toBeNull();
    expect(listPendingCaptures).toHaveBeenCalledTimes(2);
  });
});
