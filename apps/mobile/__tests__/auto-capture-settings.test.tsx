import { fireEvent, render, waitFor } from '@testing-library/react-native';
import * as Linking from 'expo-linking';
import React from 'react';
import { Share } from 'react-native';
import type {
  ClearVerificationResponse,
  ForwardingAliasResponse,
  PendingCaptureResponse,
} from '../src/api/contracts';
import { AuthProvider } from '../src/auth/AuthContext';
import type { CarentaApiClient, CarentaRuntime } from '../src/runtime/carentaRuntime';
import AutoCaptureSettingsScreen from '../app/auto-capture';

const mockBack = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({
    push: jest.fn(),
    back: mockBack,
    replace: jest.fn(),
  }),
}));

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

describe('Auto-Capture Settings & Gmail verification (#145)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('loads and displays Forwarding Alias, one-tap copy, and 3-step Vietnamese Gmail guide', async () => {
    const shareSpy = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: 'sharedAction', activityType: undefined });
    const getForwardingAlias = jest.fn(
      async (): Promise<ForwardingAliasResponse> => ({
        alias_email: 'carenta-a1b2c3d4e5f60708@ingest.carenta.app',
        created_at: '2026-12-10T10:00:00Z',
        verification: null,
      })
    );

    const runtime = createMockRuntime({ getForwardingAlias });
    const { getByTestId, getByText, queryByTestId } = await render(
      <AuthProvider runtime={runtime}>
        <AutoCaptureSettingsScreen />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('forwarding-alias-value')).toHaveTextContent(
        'carenta-a1b2c3d4e5f60708@ingest.carenta.app'
      );
    });
    expect(queryByTestId('gmail-verification-banner')).toBeNull();
    expect(getByTestId('gmail-guide-step-1')).toBeTruthy();
    expect(getByTestId('gmail-guide-step-2')).toBeTruthy();
    expect(getByTestId('gmail-guide-step-3')).toBeTruthy();

    await fireEvent.press(getByTestId('copy-forwarding-alias-button'));
    await waitFor(() => {
      expect(shareSpy).toHaveBeenCalledWith({
        message: 'carenta-a1b2c3d4e5f60708@ingest.carenta.app',
      });
      expect(getByText('Đã sao chép')).toBeTruthy();
    });
  });

  it('displays Gmail verification banner with link/code, clears on dismiss, and resets on regenerate', async () => {
    const openUrlSpy = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    const getForwardingAlias = jest.fn(
      async (): Promise<ForwardingAliasResponse> => ({
        alias_email: 'carenta-1111222233334444@ingest.carenta.app',
        created_at: '2026-12-10T10:00:00Z',
        verification: {
          code: '48291034',
          link: 'https://mail-settings.google.com/mail/vf-abc123',
          received_at: '2026-12-10T10:02:00Z',
        },
      })
    );
    const clearForwardingVerification = jest.fn(
      async (): Promise<ClearVerificationResponse> => ({
        cleared: true,
        alias_email: 'carenta-1111222233334444@ingest.carenta.app',
      })
    );
    const regenerateForwardingAlias = jest.fn(
      async (): Promise<ForwardingAliasResponse> => ({
        alias_email: 'carenta-9999888877776666@ingest.carenta.app',
        created_at: '2026-12-10T10:05:00Z',
        verification: null,
      })
    );

    const runtime = createMockRuntime({
      getForwardingAlias,
      clearForwardingVerification,
      regenerateForwardingAlias,
    });

    const { getByTestId, queryByTestId } = await render(
      <AuthProvider runtime={runtime}>
        <AutoCaptureSettingsScreen />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('gmail-verification-banner')).toBeTruthy();
    });
    expect(getByTestId('gmail-verification-code')).toHaveTextContent('48291034');

    await fireEvent.press(getByTestId('open-gmail-verification-link'));
    expect(openUrlSpy).toHaveBeenCalledWith(
      'https://mail-settings.google.com/mail/vf-abc123'
    );

    await fireEvent.press(getByTestId('clear-gmail-verification-button'));
    await waitFor(() => {
      expect(clearForwardingVerification).toHaveBeenCalledTimes(1);
      expect(queryByTestId('gmail-verification-banner')).toBeNull();
    });

    await fireEvent.press(getByTestId('regenerate-forwarding-alias-button'));
    await waitFor(() => {
      expect(regenerateForwardingAlias).toHaveBeenCalledTimes(1);
      expect(getByTestId('forwarding-alias-value')).toHaveTextContent(
        'carenta-9999888877776666@ingest.carenta.app'
      );
    });
  });

  it('triggers sample test order ("Gửi đơn mẫu test") and shows Pending Capture confirmation', async () => {
    const getForwardingAlias = jest.fn(
      async (): Promise<ForwardingAliasResponse> => ({
        alias_email: 'carenta-a1b2c3d4e5f60708@ingest.carenta.app',
        created_at: '2026-12-10T10:00:00Z',
        verification: null,
      })
    );
    const triggerSampleTestOrder = jest.fn(
      async (): Promise<PendingCaptureResponse> => ({
        id: 'pc-sample-1',
        source: 'sample_test',
        platform: 'shopee_vn',
        external_order_id: 'TESTABCDEF12',
        merchant: 'Shopee',
        order_date: '2026-12-10',
        total_paid: 135000,
        shipping_fee: 15000,
        discount_total: 10000,
        payment_method: 'shopeepay',
        needs_review: false,
        review_reason: null,
        status: 'pending',
        order_items: [
          {
            id: 'oi-1',
            name: 'Sổ tay ghi chép A5',
            quantity: 1,
            unit_price: 45000,
            line_total: 45000,
            item_category: 'study',
          },
        ],
        created_at: '2026-12-10T10:05:00Z',
      })
    );

    const runtime = createMockRuntime({
      getForwardingAlias,
      triggerSampleTestOrder,
    });
    const { getByTestId } = await render(
      <AuthProvider runtime={runtime}>
        <AutoCaptureSettingsScreen />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('send-sample-test-order-button')).toBeTruthy();
    });

    await fireEvent.press(getByTestId('send-sample-test-order-button'));
    await waitFor(() => {
      expect(triggerSampleTestOrder).toHaveBeenCalledTimes(1);
      expect(getByTestId('sample-test-order-result')).toHaveTextContent(/135\.000/);
    });
  });
});
