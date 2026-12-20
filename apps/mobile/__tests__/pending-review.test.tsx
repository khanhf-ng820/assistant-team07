import { fireEvent, render, waitFor } from '@testing-library/react-native';
import React from 'react';
import { StyleSheet } from 'react-native';
import PendingReviewScreen from '../app/pending-review';
import type {
  PendingCaptureListResponse,
  PendingCaptureResponse,
  PendingCaptureReviewResponse,
} from '../src/api/contracts';
import { ApiError } from '../src/api/errors';
import { AuthProvider } from '../src/auth/AuthContext';
import { ThemeToggleButton } from '../src/components/ThemeToggleButton';
import { ThemeProvider, type ThemeStorage } from '../src/context/ThemeContext';
import type { CarentaApiClient, CarentaRuntime } from '../src/runtime/carentaRuntime';
import { darkPalette, getComponentColors, lightPalette } from '../src/theme';

const noopThemeStorage: ThemeStorage = {
  getMode: async () => null,
  setMode: async () => {},
};

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function resolveColorOver(color: string, backgroundHex: string): [number, number, number] {
  if (color.startsWith('#')) {
    return parseHex(color);
  }
  const match = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
  if (!match) {
    throw new Error(`Unsupported color format in contrast check: ${color}`);
  }
  const r = Number(match[1]);
  const g = Number(match[2]);
  const b = Number(match[3]);
  const alpha = match[4] !== undefined ? Number(match[4]) : 1;
  const [bgR, bgG, bgB] = parseHex(backgroundHex);
  return [
    Math.round(r * alpha + bgR * (1 - alpha)),
    Math.round(g * alpha + bgG * (1 - alpha)),
    Math.round(b * alpha + bgB * (1 - alpha)),
  ];
}

function getRelativeLuminance([r, g, b]: [number, number, number]): number {
  const linearize = (channel: number) => {
    const srgb = channel / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

function getContrastRatio(fg: string, bgHex: string, containerHex = bgHex): number {
  const resolvedBg = resolveColorOver(bgHex, containerHex);
  const bgLum = getRelativeLuminance(resolvedBg);
  const bgAsHex = `#${resolvedBg.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
  const fgLum = getRelativeLuminance(resolveColorOver(fg, bgAsHex));
  const brighter = Math.max(fgLum, bgLum);
  const darker = Math.min(fgLum, bgLum);
  return (brighter + 0.05) / (darker + 0.05);
}

const mockBack = jest.fn();
const mockPush = jest.fn();
const mockReplace = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({
    back: mockBack,
    push: mockPush,
    replace: mockReplace,
  }),
}));

function createMockRuntime(overrides: Partial<CarentaApiClient>): CarentaRuntime {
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

const SAMPLE_COD_CAPTURE: PendingCaptureResponse = {
  id: 'cap-cod-1',
  source: 'shopee_email',
  platform: 'shopee_vn',
  external_order_id: '261210ABC123',
  merchant: 'Shopee',
  order_date: '2026-12-10',
  total_paid: 185000,
  shipping_fee: 15000,
  discount_total: 20000,
  payment_method: 'cod',
  needs_review: true,
  review_reason: 'math_mismatch',
  status: 'pending',
  confirmed_transaction_id: null,
  order_items: [
    {
      id: 'item-1',
      name: 'Bút gel Deli',
      quantity: 2,
      unit_price: 45000,
      line_total: 90000,
      item_category: 'study',
      transaction_id: null,
    },
    {
      id: 'item-2',
      name: 'Cáp sạc USB-C',
      quantity: 1,
      unit_price: 100000,
      line_total: 100000,
      item_category: 'tech_accessories',
      transaction_id: null,
    },
  ],
  created_at: '2026-12-10T08:00:00+07:00',
};

const SAMPLE_SHOPEEPAY_CAPTURE: PendingCaptureResponse = {
  id: 'cap-sp-2',
  source: 'sample_test',
  platform: 'shopee_vn',
  external_order_id: '261210XYZ999',
  merchant: 'Shopee',
  order_date: '2026-12-10',
  total_paid: 135000,
  shipping_fee: 0,
  discount_total: 10000,
  payment_method: 'shopeepay',
  needs_review: false,
  review_reason: null,
  status: 'pending',
  confirmed_transaction_id: null,
  order_items: [
    {
      id: 'item-3',
      name: 'Trà sữa đóng chai',
      quantity: 3,
      unit_price: 45000,
      line_total: 135000,
      item_category: 'snacks_drinks',
      transaction_id: null,
    },
  ],
  created_at: '2026-12-10T09:00:00+07:00',
};

describe('PendingReviewScreen (#148)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('displays Order Items, shipping fee, discounts, total paid, COD badge, and needs_review warning badge', async () => {
    const listPendingCaptures = jest.fn(
      async (): Promise<PendingCaptureListResponse> => ({
        items: [SAMPLE_COD_CAPTURE],
        total_count: 1,
        total_amount: 185000,
      })
    );
    const runtime = createMockRuntime({ listPendingCaptures });

    const { getByTestId, getByText } = await render(
      <AuthProvider runtime={runtime}>
        <PendingReviewScreen />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('pending-capture-card-cap-cod-1')).toBeTruthy();
    });

    expect(getByTestId('cod-badge-cap-cod-1')).toBeTruthy();
    expect(getByTestId('needs-review-badge-cap-cod-1')).toBeTruthy();
    expect(getByText('Bút gel Deli')).toBeTruthy();
    expect(getByText('Cáp sạc USB-C')).toBeTruthy();
    expect(getByTestId('shipping-fee-cap-cod-1')).toHaveTextContent(/15\.000/);
    expect(getByTestId('discount-total-cap-cod-1')).toHaveTextContent(/20\.000/);
    expect(getByTestId('total-paid-cap-cod-1')).toHaveTextContent(/185\.000/);
  });

  it('allows editing amount, category, date, note, and item_category before confirming', async () => {
    const listPendingCaptures = jest.fn(
      async (): Promise<PendingCaptureListResponse> => ({
        items: [SAMPLE_COD_CAPTURE],
        total_count: 1,
        total_amount: 185000,
      })
    );
    const reviewPendingCapture = jest.fn(
      async (): Promise<PendingCaptureReviewResponse> => ({
        pending_capture: {
          ...SAMPLE_COD_CAPTURE,
          status: 'confirmed',
          confirmed_transaction_id: 'tx-100',
        },
        transaction: {
          id: 'tx-100',
          amount: 190000,
          kind: 'expense',
          category: 'education',
          date: '2026-12-09',
          note: 'Đơn văn phòng phẩm',
          idempotency_key: 'pending-capture:cap-cod-1',
          created_at: '2026-12-10T10:00:00Z',
        },
        budget_summary: null,
      })
    );
    const runtime = createMockRuntime({ listPendingCaptures, reviewPendingCapture });

    const { getByTestId, queryByTestId } = await render(
      <AuthProvider runtime={runtime}>
        <PendingReviewScreen />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('pending-capture-card-cap-cod-1')).toBeTruthy();
    });

    await fireEvent.changeText(getByTestId('amount-input-cap-cod-1'), '190000');
    await fireEvent.press(getByTestId('category-chip-cap-cod-1-education'));
    await fireEvent.changeText(getByTestId('date-input-cap-cod-1'), '2026-12-09');
    await fireEvent.changeText(getByTestId('note-input-cap-cod-1'), 'Đơn văn phòng phẩm');
    await fireEvent.press(getByTestId('item-category-item-1-dorm_living'));
    await fireEvent.press(getByTestId('confirm-button-cap-cod-1'));

    await waitFor(() => {
      expect(reviewPendingCapture).toHaveBeenCalledWith('cap-cod-1', {
        action: 'CONFIRM',
        amount: 190000,
        category: 'education',
        date: '2026-12-09',
        note: 'Đơn văn phòng phẩm',
        item_categories: {
          'item-1': 'dorm_living',
          'item-2': 'tech_accessories',
        },
      });
    });

    await waitFor(() => {
      expect(queryByTestId('pending-capture-card-cap-cod-1')).toBeNull();
    });
  });

  it('ignores a pending capture and removes it from the list', async () => {
    const listPendingCaptures = jest.fn(
      async (): Promise<PendingCaptureListResponse> => ({
        items: [SAMPLE_SHOPEEPAY_CAPTURE],
        total_count: 1,
        total_amount: 135000,
      })
    );
    const reviewPendingCapture = jest.fn(
      async (): Promise<PendingCaptureReviewResponse> => ({
        pending_capture: {
          ...SAMPLE_SHOPEEPAY_CAPTURE,
          status: 'ignored',
        },
        transaction: null,
        budget_summary: null,
      })
    );
    const runtime = createMockRuntime({ listPendingCaptures, reviewPendingCapture });

    const { getByRole, getByTestId, queryByTestId } = await render(
      <AuthProvider runtime={runtime}>
        <PendingReviewScreen />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('pending-capture-card-cap-sp-2')).toBeTruthy();
    });

    await fireEvent.press(getByTestId('ignore-button-cap-sp-2'));

    await waitFor(() => {
      expect(reviewPendingCapture).toHaveBeenCalledWith('cap-sp-2', {
        action: 'IGNORE',
      });
    });

    await waitFor(() => {
      expect(queryByTestId('pending-capture-card-cap-sp-2')).toBeNull();
      expect(getByTestId('pending-review-empty')).toBeTruthy();
    });

    await fireEvent.press(getByRole('button', { name: 'Quay về Thống kê' }));
    expect(mockReplace).toHaveBeenCalledWith('/stats');
    expect(mockBack).not.toHaveBeenCalled();
  });

  it('highlights duplicate candidate and allows attaching Order Items to existing transaction without double-counting', async () => {
    const duplicateCapture: PendingCaptureResponse = {
      ...SAMPLE_SHOPEEPAY_CAPTURE,
      id: 'cap-dup-1',
      matched_transaction_id: 'tx-existing-1',
      duplicate_candidate: {
        id: 'tx-existing-1',
        amount: 135000,
        category: 'shopping',
        date: '2026-12-10',
        note: 'ShopeePay manual entry',
      },
    };
    const listPendingCaptures = jest.fn(
      async (): Promise<PendingCaptureListResponse> => ({
        items: [duplicateCapture],
        total_count: 1,
        total_amount: 135000,
      })
    );
    const reviewPendingCapture = jest.fn(
      async (): Promise<PendingCaptureReviewResponse> => ({
        pending_capture: {
          ...duplicateCapture,
          status: 'attached',
          confirmed_transaction_id: 'tx-existing-1',
        },
        transaction: {
          id: 'tx-existing-1',
          amount: 135000,
          kind: 'expense',
          category: 'shopping',
          date: '2026-12-10',
          note: 'ShopeePay manual entry',
          idempotency_key: 'manual-1',
          created_at: '2026-12-10T08:00:00Z',
        },
        budget_summary: null,
      })
    );
    const runtime = createMockRuntime({ listPendingCaptures, reviewPendingCapture });

    const { getByTestId, queryByTestId } = await render(
      <AuthProvider runtime={runtime}>
        <PendingReviewScreen />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('duplicate-banner-cap-dup-1')).toBeTruthy();
    });

    expect(getByTestId('duplicate-badge-cap-dup-1')).toBeTruthy();
    expect(getByTestId('duplicate-banner-cap-dup-1')).toHaveTextContent(/ShopeePay manual entry/);
    expect(getByTestId('duplicate-banner-cap-dup-1')).toHaveTextContent(/2026-12-10/);
    expect(getByTestId('duplicate-banner-cap-dup-1')).toHaveTextContent(/Mua sắm/);
    expect(getByTestId('attach-button-cap-dup-1')).toBeTruthy();
    expect(getByTestId('confirm-button-cap-dup-1')).toHaveTextContent('Tạo giao dịch mới');
    expect(getByTestId('ignore-button-cap-dup-1')).toBeTruthy();

    await fireEvent.press(getByTestId('item-category-item-3-study'));
    await fireEvent.press(getByTestId('attach-button-cap-dup-1'));

    await waitFor(() => {
      expect(reviewPendingCapture).toHaveBeenCalledWith('cap-dup-1', {
        action: 'ATTACH',
        target_transaction_id: 'tx-existing-1',
        item_categories: {
          'item-3': 'study',
        },
      });
    });

    await waitFor(() => {
      expect(queryByTestId('pending-capture-card-cap-dup-1')).toBeNull();
    });
  });

  it('requires explicit large-amount confirmation before sending confirm_large_amount: true for >= 5,000,000 VND', async () => {
    const largeCapture: PendingCaptureResponse = {
      ...SAMPLE_SHOPEEPAY_CAPTURE,
      id: 'cap-large-1',
      total_paid: 6000000,
      order_items: [],
    };
    const reviewPendingCapture = jest.fn<
      Promise<PendingCaptureReviewResponse>,
      Parameters<CarentaApiClient['reviewPendingCapture']>
    >(async () => ({
      pending_capture: { ...largeCapture, status: 'confirmed' },
      transaction: {
        id: 'tx-large-1',
        amount: 6000000,
        kind: 'expense',
        category: 'shopping',
        date: '2026-12-10',
        note: 'Shopee #261210XYZ999',
        idempotency_key: 'pending-capture:cap-large-1',
        created_at: '2026-12-10T08:05:00+07:00',
      },
      budget_summary: null,
    }));

    const runtime = createMockRuntime({
      listPendingCaptures: async (): Promise<PendingCaptureListResponse> => ({
        items: [largeCapture],
        total_count: 1,
        total_amount: 6000000,
      }),
      reviewPendingCapture,
    });

    const { getByTestId } = await render(
      <AuthProvider runtime={runtime}>
        <PendingReviewScreen />
      </AuthProvider>
    );

    await waitFor(() => expect(getByTestId('confirm-button-cap-large-1')).toBeTruthy());

    // First press arms confirmation for current draft without calling API.
    await fireEvent.press(getByTestId('confirm-button-cap-large-1'));
    expect(reviewPendingCapture).not.toHaveBeenCalled();
    expect(getByTestId('large-amount-confirm-banner-cap-large-1')).toBeTruthy();

    // Second press confirms with confirm_large_amount: true.
    await fireEvent.press(getByTestId('confirm-button-cap-large-1'));
    await waitFor(() => {
      expect(reviewPendingCapture).toHaveBeenCalledWith(
        'cap-large-1',
        expect.objectContaining({
          action: 'CONFIRM',
          amount: 6000000,
          confirm_large_amount: true,
        })
      );
    });
  });

  it('resets large-amount confirmation consent when the draft changes', async () => {
    const largeCapture: PendingCaptureResponse = {
      ...SAMPLE_SHOPEEPAY_CAPTURE,
      id: 'cap-large-2',
      total_paid: 6000000,
      order_items: [],
    };
    const reviewPendingCapture = jest.fn<
      Promise<PendingCaptureReviewResponse>,
      Parameters<CarentaApiClient['reviewPendingCapture']>
    >(async () => ({
      pending_capture: { ...largeCapture, status: 'confirmed' },
      transaction: null,
      budget_summary: null,
    }));

    const runtime = createMockRuntime({
      listPendingCaptures: async (): Promise<PendingCaptureListResponse> => ({
        items: [largeCapture],
        total_count: 1,
        total_amount: 6000000,
      }),
      reviewPendingCapture,
    });

    const { getByTestId } = await render(
      <AuthProvider runtime={runtime}>
        <PendingReviewScreen />
      </AuthProvider>
    );

    await waitFor(() => expect(getByTestId('confirm-button-cap-large-2')).toBeTruthy());

    // Arm consent for 6,000,000 VND draft.
    await fireEvent.press(getByTestId('confirm-button-cap-large-2'));
    expect(getByTestId('large-amount-confirm-banner-cap-large-2')).toBeTruthy();

    // Edit draft amount -> consent must reset.
    await fireEvent.changeText(getByTestId('amount-input-cap-large-2'), '7000000');

    // Pressing Confirm after draft edit must re-prompt instead of sending confirm_large_amount: true.
    await fireEvent.press(getByTestId('confirm-button-cap-large-2'));
    expect(reviewPendingCapture).not.toHaveBeenCalled();

    // Confirming the modified draft sends confirm_large_amount: true with the new amount.
    await fireEvent.press(getByTestId('confirm-button-cap-large-2'));
    await waitFor(() => {
      expect(reviewPendingCapture).toHaveBeenCalledWith(
        'cap-large-2',
        expect.objectContaining({
          action: 'CONFIRM',
          amount: 7000000,
          confirm_large_amount: true,
        })
      );
    });
  });

  it('enforces the exact 5,000,000 VND threshold boundary (requires two presses at 5,000,000 and one press at 4,999,999)', async () => {
    const exactThresholdCapture: PendingCaptureResponse = {
      ...SAMPLE_SHOPEEPAY_CAPTURE,
      id: 'cap-threshold-exact',
      total_paid: 5000000,
      order_items: [],
    };
    const belowThresholdCapture: PendingCaptureResponse = {
      ...SAMPLE_SHOPEEPAY_CAPTURE,
      id: 'cap-threshold-below',
      total_paid: 4999999,
      order_items: [],
    };
    const reviewPendingCapture = jest.fn<
      Promise<PendingCaptureReviewResponse>,
      Parameters<CarentaApiClient['reviewPendingCapture']>
    >(async (captureId) => ({
      pending_capture: {
        ...(captureId === 'cap-threshold-exact' ? exactThresholdCapture : belowThresholdCapture),
        status: 'confirmed',
      },
      transaction: null,
      budget_summary: null,
    }));

    const runtime = createMockRuntime({
      listPendingCaptures: async (): Promise<PendingCaptureListResponse> => ({
        items: [exactThresholdCapture, belowThresholdCapture],
        total_count: 2,
        total_amount: 9999999,
      }),
      reviewPendingCapture,
    });

    const { getByTestId, queryByTestId } = await render(
      <AuthProvider runtime={runtime}>
        <PendingReviewScreen />
      </AuthProvider>
    );

    await waitFor(() => expect(getByTestId('confirm-button-cap-threshold-exact')).toBeTruthy());

    // 4,999,999 VND submits immediately on first press without confirm_large_amount.
    await fireEvent.press(getByTestId('confirm-button-cap-threshold-below'));
    await waitFor(() => {
      expect(reviewPendingCapture).toHaveBeenCalledTimes(1);
    });
    const belowCallPayload = reviewPendingCapture.mock.calls[0][1];
    expect(belowCallPayload.action).toBe('CONFIRM');
    expect(belowCallPayload.amount).toBe(4999999);
    expect(belowCallPayload.confirm_large_amount).toBeUndefined();
    expect(queryByTestId('large-amount-confirm-banner-cap-threshold-below')).toBeNull();

    // 5,000,000 VND requires two presses and sends confirm_large_amount: true.
    await fireEvent.press(getByTestId('confirm-button-cap-threshold-exact'));
    expect(reviewPendingCapture).toHaveBeenCalledTimes(1);
    expect(getByTestId('large-amount-confirm-banner-cap-threshold-exact')).toBeTruthy();

    await fireEvent.press(getByTestId('confirm-button-cap-threshold-exact'));
    await waitFor(() => {
      expect(reviewPendingCapture).toHaveBeenCalledTimes(2);
    });
    expect(reviewPendingCapture).toHaveBeenNthCalledWith(
      2,
      'cap-threshold-exact',
      expect.objectContaining({
        action: 'CONFIRM',
        amount: 5000000,
        confirm_large_amount: true,
      })
    );
  });

  it('refreshes duplicate candidates after ATTACH success while preserving unsaved edits on remaining cards', async () => {
    const sharedCandidate = {
      id: 'tx-existing-shared',
      amount: 135000,
      category: 'shopping',
      date: '2026-12-10',
      note: 'Shared candidate',
    };
    const cap1: PendingCaptureResponse = {
      ...SAMPLE_SHOPEEPAY_CAPTURE,
      id: 'cap-att-1',
      matched_transaction_id: 'tx-existing-shared',
      duplicate_candidate: sharedCandidate,
    };
    const cap2: PendingCaptureResponse = {
      ...SAMPLE_SHOPEEPAY_CAPTURE,
      id: 'cap-att-2',
      external_order_id: '261210XYZ999',
      matched_transaction_id: 'tx-existing-shared',
      duplicate_candidate: sharedCandidate,
    };
    const cap2Refreshed: PendingCaptureResponse = {
      ...cap2,
      matched_transaction_id: null,
      duplicate_candidate: null,
    };

    const listPendingCaptures = jest
      .fn<Promise<PendingCaptureListResponse>, []>()
      .mockResolvedValueOnce({
        items: [cap1, cap2],
        total_count: 2,
        total_amount: 270000,
      })
      .mockResolvedValueOnce({
        items: [cap2Refreshed],
        total_count: 1,
        total_amount: 135000,
      });

    const reviewPendingCapture = jest.fn(
      async (): Promise<PendingCaptureReviewResponse> => ({
        pending_capture: {
          ...cap1,
          status: 'attached',
          confirmed_transaction_id: 'tx-existing-shared',
        },
        transaction: {
          id: 'tx-existing-shared',
          amount: 135000,
          kind: 'expense',
          category: 'shopping',
          date: '2026-12-10',
          note: 'Shared candidate',
          idempotency_key: 'manual-shared',
          created_at: '2026-12-10T08:00:00Z',
        },
        budget_summary: null,
      })
    );

    const runtime = createMockRuntime({ listPendingCaptures, reviewPendingCapture });
    const { getByTestId, queryByTestId } = await render(
      <AuthProvider runtime={runtime}>
        <PendingReviewScreen />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('duplicate-banner-cap-att-1')).toBeTruthy();
      expect(getByTestId('duplicate-banner-cap-att-2')).toBeTruthy();
    });

    await fireEvent.changeText(getByTestId('note-input-cap-att-2'), 'Unsaved note on card 2');
    await fireEvent.press(getByTestId('attach-button-cap-att-1'));

    await waitFor(() => {
      expect(listPendingCaptures).toHaveBeenCalledTimes(2);
    });
    await waitFor(() => {
      expect(queryByTestId('pending-capture-card-cap-att-1')).toBeNull();
      expect(queryByTestId('duplicate-banner-cap-att-2')).toBeNull();
    });
    expect(getByTestId('note-input-cap-att-2').props.value).toBe('Unsaved note on card 2');
  });

  it('refreshes duplicate candidates after TARGET_TRANSACTION_ALREADY_CLAIMED while preserving unsaved edits', async () => {
    const sharedCandidate = {
      id: 'tx-claimed-1',
      amount: 135000,
      category: 'shopping',
      date: '2026-12-10',
      note: 'Claimed candidate',
    };
    const cap1: PendingCaptureResponse = {
      ...SAMPLE_SHOPEEPAY_CAPTURE,
      id: 'cap-claim-1',
      matched_transaction_id: 'tx-claimed-1',
      duplicate_candidate: sharedCandidate,
    };
    const cap2: PendingCaptureResponse = {
      ...SAMPLE_SHOPEEPAY_CAPTURE,
      id: 'cap-claim-2',
      external_order_id: '261210CLM222',
      matched_transaction_id: 'tx-claimed-1',
      duplicate_candidate: sharedCandidate,
    };

    const listPendingCaptures = jest
      .fn<Promise<PendingCaptureListResponse>, []>()
      .mockResolvedValueOnce({
        items: [cap1, cap2],
        total_count: 2,
        total_amount: 270000,
      })
      .mockResolvedValueOnce({
        items: [
          { ...cap1, matched_transaction_id: null, duplicate_candidate: null },
          { ...cap2, matched_transaction_id: null, duplicate_candidate: null },
        ],
        total_count: 2,
        total_amount: 270000,
      });

    const reviewPendingCapture = jest.fn(async () => {
      throw new ApiError({
        code: 'TARGET_TRANSACTION_ALREADY_CLAIMED',
        message: 'Target transaction is already linked to another captured order.',
        status: 409,
        retryable: false,
      });
    });

    const runtime = createMockRuntime({ listPendingCaptures, reviewPendingCapture });
    const { getByTestId, queryByTestId } = await render(
      <AuthProvider runtime={runtime}>
        <PendingReviewScreen />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('duplicate-banner-cap-claim-1')).toBeTruthy();
      expect(getByTestId('duplicate-banner-cap-claim-2')).toBeTruthy();
    });

    await fireEvent.changeText(getByTestId('note-input-cap-claim-2'), 'Unsaved claim-2 note');
    await fireEvent.press(getByTestId('attach-button-cap-claim-1'));

    await waitFor(() => {
      expect(listPendingCaptures).toHaveBeenCalledTimes(2);
    });
    await waitFor(() => {
      expect(getByTestId('error-cap-claim-1')).toBeTruthy();
      expect(queryByTestId('duplicate-banner-cap-claim-1')).toBeNull();
      expect(queryByTestId('duplicate-banner-cap-claim-2')).toBeNull();
    });
    expect(getByTestId('note-input-cap-claim-2').props.value).toBe('Unsaved claim-2 note');
  });

  it('prevents delayed refresh responses from restoring captures reviewed while refresh was in flight', async () => {
    const sharedCandidate = {
      id: 'tx-race-shared',
      amount: 135000,
      category: 'shopping',
      date: '2026-12-10',
      note: 'Shared race candidate',
    };
    const capA: PendingCaptureResponse = {
      ...SAMPLE_SHOPEEPAY_CAPTURE,
      id: 'cap-race-a',
      external_order_id: '261210RACEA',
      matched_transaction_id: 'tx-race-shared',
      duplicate_candidate: sharedCandidate,
    };
    const capB: PendingCaptureResponse = {
      ...SAMPLE_SHOPEEPAY_CAPTURE,
      id: 'cap-race-b',
      external_order_id: '261210RACEB',
      matched_transaction_id: null,
      duplicate_candidate: null,
    };
    const capC: PendingCaptureResponse = {
      ...SAMPLE_SHOPEEPAY_CAPTURE,
      id: 'cap-race-c',
      external_order_id: '261210RACEC',
      matched_transaction_id: 'tx-race-shared',
      duplicate_candidate: sharedCandidate,
    };

    let resolveDelayedRefresh!: (value: PendingCaptureListResponse) => void;
    const delayedRefreshPromise = new Promise<PendingCaptureListResponse>((resolve) => {
      resolveDelayedRefresh = resolve;
    });

    const listPendingCaptures = jest
      .fn<Promise<PendingCaptureListResponse>, []>()
      .mockResolvedValueOnce({
        items: [capA, capB, capC],
        total_count: 3,
        total_amount: 405000,
      })
      .mockReturnValueOnce(delayedRefreshPromise);

    const reviewPendingCapture = jest.fn(
      async (captureId: string): Promise<PendingCaptureReviewResponse> => ({
        pending_capture: {
          ...(captureId === 'cap-race-a' ? capA : capB),
          status: captureId === 'cap-race-a' ? 'attached' : 'ignored',
        },
        transaction: null,
        budget_summary: null,
      })
    );

    const runtime = createMockRuntime({ listPendingCaptures, reviewPendingCapture });
    const { getByTestId, queryByTestId } = await render(
      <AuthProvider runtime={runtime}>
        <PendingReviewScreen />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('pending-capture-card-cap-race-a')).toBeTruthy();
      expect(getByTestId('pending-capture-card-cap-race-b')).toBeTruthy();
      expect(getByTestId('pending-capture-card-cap-race-c')).toBeTruthy();
    });

    await fireEvent.changeText(getByTestId('note-input-cap-race-c'), 'Unsaved race note C');
    // Attach A starts delayedRefreshPromise.
    await fireEvent.press(getByTestId('attach-button-cap-race-a'));
    await waitFor(() => {
      expect(listPendingCaptures).toHaveBeenCalledTimes(2);
    });

    // While A's refresh is still in flight, user ignores B.
    await fireEvent.press(getByTestId('ignore-button-cap-race-b'));
    await waitFor(() => {
      expect(queryByTestId('pending-capture-card-cap-race-b')).toBeNull();
    });

    // Delayed refresh resolves with snapshot containing B and updated C.
    resolveDelayedRefresh({
      items: [
        capB,
        { ...capC, matched_transaction_id: null, duplicate_candidate: null },
      ],
      total_count: 2,
      total_amount: 270000,
    });

    await waitFor(() => {
      expect(queryByTestId('duplicate-banner-cap-race-c')).toBeNull();
    });
    expect(queryByTestId('pending-capture-card-cap-race-b')).toBeNull();
    expect(getByTestId('note-input-cap-race-c').props.value).toBe('Unsaved race note C');
  });

  it('shows a nonblocking error with retry when candidate refresh fails and clears it on retry', async () => {
    const sharedCandidate = {
      id: 'tx-err-shared',
      amount: 135000,
      category: 'shopping',
      date: '2026-12-10',
      note: 'Shared err candidate',
    };
    const cap1: PendingCaptureResponse = {
      ...SAMPLE_SHOPEEPAY_CAPTURE,
      id: 'cap-ref-err-1',
      matched_transaction_id: 'tx-err-shared',
      duplicate_candidate: sharedCandidate,
    };
    const cap2: PendingCaptureResponse = {
      ...SAMPLE_SHOPEEPAY_CAPTURE,
      id: 'cap-ref-err-2',
      external_order_id: '261210ERR222',
      matched_transaction_id: 'tx-err-shared',
      duplicate_candidate: sharedCandidate,
    };

    const listPendingCaptures = jest
      .fn<Promise<PendingCaptureListResponse>, []>()
      .mockResolvedValueOnce({
        items: [cap1, cap2],
        total_count: 2,
        total_amount: 270000,
      })
      .mockRejectedValueOnce(new Error('Network timeout'))
      .mockResolvedValueOnce({
        items: [{ ...cap2, matched_transaction_id: null, duplicate_candidate: null }],
        total_count: 1,
        total_amount: 135000,
      });

    const reviewPendingCapture = jest.fn(
      async (): Promise<PendingCaptureReviewResponse> => ({
        pending_capture: { ...cap1, status: 'attached', confirmed_transaction_id: 'tx-err-shared' },
        transaction: null,
        budget_summary: null,
      })
    );

    const runtime = createMockRuntime({ listPendingCaptures, reviewPendingCapture });
    const { getByTestId, queryByTestId } = await render(
      <AuthProvider runtime={runtime}>
        <PendingReviewScreen />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('pending-capture-card-cap-ref-err-2')).toBeTruthy();
    });
    await fireEvent.changeText(getByTestId('note-input-cap-ref-err-2'), 'Keep draft on refresh error');

    await fireEvent.press(getByTestId('attach-button-cap-ref-err-1'));
    await waitFor(() => {
      expect(getByTestId('pending-refresh-error-banner')).toBeTruthy();
    });
    expect(getByTestId('pending-capture-card-cap-ref-err-2')).toBeTruthy();
    expect(getByTestId('note-input-cap-ref-err-2').props.value).toBe('Keep draft on refresh error');

    await fireEvent.press(getByTestId('pending-refresh-retry-button'));
    await waitFor(() => {
      expect(queryByTestId('pending-refresh-error-banner')).toBeNull();
      expect(queryByTestId('duplicate-banner-cap-ref-err-2')).toBeNull();
    });
    expect(getByTestId('note-input-cap-ref-err-2').props.value).toBe('Keep draft on refresh error');
  });

  it('themes surfaces, badges, chips, fee summary, and inputs for dark mode with WCAG AA info contrast and updates on runtime toggle', async () => {
    const darkColors = getComponentColors(darkPalette);
    const lightColors = getComponentColors(lightPalette);
    const fullCapture: PendingCaptureResponse = {
      ...SAMPLE_COD_CAPTURE,
      id: 'cap-dark-1',
      matched_transaction_id: 'tx-existing-dark',
      duplicate_candidate: {
        id: 'tx-existing-dark',
        amount: 185000,
        category: 'shopping',
        date: '2026-12-10',
        note: 'Shopee manual match',
      },
    };
    let resolveList!: (value: PendingCaptureListResponse) => void;
    const listPromise = new Promise<PendingCaptureListResponse>((resolve) => {
      resolveList = resolve;
    });
    const listPendingCaptures = jest.fn(() => listPromise);
    const runtime = createMockRuntime({ listPendingCaptures });

    const { getByTestId, getByText } = await render(
      <ThemeProvider initialMode="dark" storage={noopThemeStorage}>
        <AuthProvider runtime={runtime}>
          <ThemeToggleButton />
          <PendingReviewScreen />
        </AuthProvider>
      </ThemeProvider>
    );

    expect(getByTestId('pending-review-loading-indicator').props.color).toBe(darkColors.primary);

    resolveList({
      items: [fullCapture],
      total_count: 1,
      total_amount: 185000,
    });

    await waitFor(() => {
      expect(getByTestId('pending-capture-card-cap-dark-1')).toBeTruthy();
    });

    expect(StyleSheet.flatten(getByTestId('pending-review-safe-area').props.style).backgroundColor).toBe(
      darkColors.background
    );
    expect(StyleSheet.flatten(getByTestId('pending-review-top-bar').props.style)).toMatchObject({
      backgroundColor: darkColors.surface,
      borderBottomColor: darkColors.borderSubtle,
    });
    expect(StyleSheet.flatten(getByText('Duyệt đơn Shopee').props.style).color).toBe(darkColors.text);
    expect(StyleSheet.flatten(getByText('‹ Quay lại').props.style).color).toBe(darkColors.primary);
    expect(StyleSheet.flatten(getByText('Làm mới').props.style).color).toBe(darkColors.primary);

    expect(StyleSheet.flatten(getByTestId('cod-badge-cap-dark-1').props.style).backgroundColor).toBe(
      darkColors.infoSoft
    );
    const codTextColor = StyleSheet.flatten(getByText('COD').props.style).color as string;
    expect(codTextColor).toBe(darkColors.blue);
    expect(getContrastRatio(codTextColor, darkColors.infoSoft, darkPalette.surfaceCard)).toBeGreaterThanOrEqual(
      4.5
    );

    expect(StyleSheet.flatten(getByTestId('needs-review-badge-cap-dark-1').props.style)).toMatchObject({
      backgroundColor: darkColors.warningLight,
      borderColor: darkColors.warning,
    });
    expect(StyleSheet.flatten(getByText('Cần kiểm tra').props.style).color).toBe(darkColors.warning);

    expect(StyleSheet.flatten(getByTestId('duplicate-badge-cap-dark-1').props.style)).toMatchObject({
      backgroundColor: darkColors.warningLight,
      borderColor: darkColors.warning,
    });
    expect(StyleSheet.flatten(getByTestId('duplicate-banner-cap-dark-1').props.style)).toMatchObject({
      backgroundColor: darkColors.warningLight,
      borderColor: darkColors.warning,
    });

    expect(StyleSheet.flatten(getByTestId('item-category-item-1-study').props.style)).toMatchObject({
      backgroundColor: darkColors.primary,
      borderColor: darkColors.primary,
    });
    expect(StyleSheet.flatten(getByTestId('category-chip-cap-dark-1-shopping').props.style)).toMatchObject({
      backgroundColor: darkColors.primary,
      borderColor: darkColors.primary,
    });
    expect(StyleSheet.flatten(getByText('Mua sắm').props.style).color).toBe(darkPalette.onPrimary);
    expect(StyleSheet.flatten(getByTestId('category-chip-cap-dark-1-food').props.style)).toMatchObject({
      backgroundColor: darkColors.pillBg,
      borderColor: darkColors.border,
    });
    expect(StyleSheet.flatten(getByText('Ăn uống').props.style).color).toBe(darkColors.muted);

    expect(StyleSheet.flatten(getByTestId('fee-summary-cap-dark-1').props.style).backgroundColor).toBe(
      darkColors.background
    );
    expect(StyleSheet.flatten(getByTestId('discount-total-cap-dark-1').props.style).color).toBe(
      darkColors.success
    );
    expect(StyleSheet.flatten(getByTestId('total-paid-cap-dark-1').props.style).color).toBe(
      darkColors.primary
    );

    for (const inputId of [
      'amount-input-cap-dark-1',
      'date-input-cap-dark-1',
      'note-input-cap-dark-1',
    ]) {
      const input = getByTestId(inputId);
      expect(StyleSheet.flatten(input.props.style)).toMatchObject({
        backgroundColor: darkColors.surfaceSubtle,
        borderColor: darkColors.border,
        color: darkColors.text,
      });
      expect(input.props.placeholderTextColor).toBe(darkColors.muted);
    }

    await fireEvent.press(getByTestId('theme-toggle-button'));

    expect(StyleSheet.flatten(getByTestId('pending-review-safe-area').props.style).backgroundColor).toBe(
      lightColors.background
    );
    expect(StyleSheet.flatten(getByTestId('pending-review-top-bar').props.style)).toMatchObject({
      backgroundColor: lightColors.surface,
      borderBottomColor: lightColors.borderSubtle,
    });
    expect(StyleSheet.flatten(getByText('Mua sắm').props.style).color).toBe(lightPalette.onPrimary);
    expect(StyleSheet.flatten(getByTestId('cod-badge-cap-dark-1').props.style).backgroundColor).toBe(
      lightColors.infoSoft
    );
    expect(StyleSheet.flatten(getByTestId('note-input-cap-dark-1').props.style)).toMatchObject({
      backgroundColor: lightColors.surfaceSubtle,
      borderColor: lightColors.border,
      color: lightColors.text,
    });
    expect(getByTestId('note-input-cap-dark-1').props.placeholderTextColor).toBe(lightColors.muted);
  });

  it('constrains top bar, card header, order item rows, and action rows for narrow viewports', async () => {
    const fullCapture: PendingCaptureResponse = {
      ...SAMPLE_COD_CAPTURE,
      id: 'cap-narrow-1',
      matched_transaction_id: 'tx-existing-narrow',
      duplicate_candidate: {
        id: 'tx-existing-narrow',
        amount: 185000,
        category: 'shopping',
        date: '2026-12-10',
        note: 'Shopee narrow test',
      },
    };
    const runtime = createMockRuntime({
      listPendingCaptures: async () => ({
        items: [fullCapture],
        total_count: 1,
        total_amount: 185000,
      }),
    });

    const { getByTestId, getByText } = await render(
      <ThemeProvider initialMode="dark" storage={noopThemeStorage}>
        <AuthProvider runtime={runtime}>
          <PendingReviewScreen />
        </AuthProvider>
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(getByTestId('pending-capture-card-cap-narrow-1')).toBeTruthy();
    });

    const title = getByText('Duyệt đơn Shopee');
    expect(StyleSheet.flatten(title.props.style)).toMatchObject({
      flex: 1,
      flexShrink: 1,
      minWidth: 0,
      textAlign: 'center',
    });
    expect(title.props.numberOfLines).toBe(1);
    expect(title.props.ellipsizeMode).toBe('tail');
    expect(StyleSheet.flatten(getByTestId('pending-review-back-button').props.style).flexShrink).toBe(
      0
    );
    expect(
      StyleSheet.flatten(getByTestId('pending-review-refresh-button').props.style).flexShrink
    ).toBe(0);

    expect(StyleSheet.flatten(getByTestId('pending-card-header-cap-narrow-1').props.style)).toMatchObject({
      flexDirection: 'row',
      flexWrap: 'wrap',
    });
    expect(
      StyleSheet.flatten(getByTestId('pending-card-header-left-cap-narrow-1').props.style)
    ).toMatchObject({
      flex: 1,
      minWidth: 140,
    });

    const itemName = getByText('Bút gel Deli');
    expect(StyleSheet.flatten(itemName.props.style)).toMatchObject({
      flex: 1,
      flexShrink: 1,
      minWidth: 0,
    });
    expect(itemName.props.numberOfLines).toBe(2);

    expect(StyleSheet.flatten(getByTestId('pending-action-row-cap-narrow-1').props.style)).toMatchObject({
      flexDirection: 'row',
      flexWrap: 'wrap',
    });
  });
});
