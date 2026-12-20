import { fireEvent, render, waitFor } from '@testing-library/react-native';
import React from 'react';
import StatsScreen from '../app/(tabs)/stats';
import {
  ITEM_CATEGORY_LABELS,
  parseItemizedStatsResponse,
  type ItemizedStatsResponse,
} from '../src/api/contracts';
import { AuthProvider } from '../src/auth/AuthContext';
import { LedgerProvider } from '../src/context/LedgerContext';
import { NotificationProvider } from '../src/context/NotificationContext';
import type { CarentaApiClient, CarentaRuntime } from '../src/runtime/carentaRuntime';

const mockPush = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({
    push: mockPush,
    back: jest.fn(),
    replace: jest.fn(),
  }),
  usePathname: () => '/stats',
  useFocusEffect: () => {},
}));

function createMockRuntime(overrides: Partial<CarentaApiClient>): CarentaRuntime {
  const apiClient = {
    getHealth: jest.fn().mockResolvedValue({ status: 'ok', service: 'carenta-api' }),
    listPendingCaptures: jest.fn().mockResolvedValue({
      items: [],
      total_count: 0,
      total_amount: 0,
    }),
    getAssistantSnapshot: jest.fn().mockRejectedValue(new Error('not needed')),
    getBudgetSummary: jest.fn().mockRejectedValue(new Error('not needed')),
    listProactiveTriggers: jest.fn().mockResolvedValue({ items: [], total: 0 }),
    listTransactions: jest.fn().mockResolvedValue({ items: [], total: 0 }),
    getHabitSuggestion: jest.fn().mockResolvedValue({ suggestion: null }),
    ...overrides,
  } as unknown as CarentaApiClient;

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

const SAMPLE_ITEMIZED_MONTH: ItemizedStatsResponse = {
  period: 'month',
  start_date: '2026-12-01',
  end_date: '2026-12-31',
  total_amount: 225000,
  total_items: 3,
  order_count: 2,
  categories: [
    {
      category: 'study',
      label: 'Học tập',
      amount: 45000,
      item_count: 1,
      percentage: 20,
    },
    {
      category: 'snacks_drinks',
      label: 'Ăn vặt & Đồ uống',
      amount: 30000,
      item_count: 1,
      percentage: 13.3,
    },
    {
      category: 'fashion',
      label: 'Thời trang',
      amount: 0,
      item_count: 0,
      percentage: 0,
    },
    {
      category: 'tech_accessories',
      label: 'Phụ kiện & Công nghệ',
      amount: 150000,
      item_count: 1,
      percentage: 66.7,
    },
    {
      category: 'personal_care',
      label: 'Chăm sóc cá nhân',
      amount: 0,
      item_count: 0,
      percentage: 0,
    },
    {
      category: 'dorm_living',
      label: 'Đồ dùng phòng trọ',
      amount: 0,
      item_count: 0,
      percentage: 0,
    },
    {
      category: 'other',
      label: 'Khác',
      amount: 0,
      item_count: 0,
      percentage: 0,
    },
  ],
  top_items: [
    {
      name: 'Chuột không dây Logitech',
      item_category: 'tech_accessories',
      quantity: 1,
      total_amount: 150000,
      order_count: 1,
    },
    {
      name: 'Bút gel Deli',
      item_category: 'study',
      quantity: 1,
      total_amount: 45000,
      order_count: 1,
    },
  ],
};

describe('Itemized Stats ("Bạn đã mua gì?") (#150)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('parses ItemizedStatsResponse and exposes canonical Vietnamese category labels', () => {
    const parsed = parseItemizedStatsResponse(SAMPLE_ITEMIZED_MONTH);
    expect(parsed.total_amount).toBe(225000);
    expect(parsed.top_items).toHaveLength(2);
    expect(ITEM_CATEGORY_LABELS).toEqual({
      study: 'Học tập',
      snacks_drinks: 'Ăn vặt & Đồ uống',
      fashion: 'Thời trang',
      tech_accessories: 'Phụ kiện & Công nghệ',
      personal_care: 'Chăm sóc cá nhân',
      dorm_living: 'Đồ dùng phòng trọ',
      other: 'Khác',
    });
  });

  it('renders the "Bạn đã mua gì?" card in StatsScreen with 7 categories, top items, and period toggle', async () => {
    const getItemizedStats = jest
      .fn()
      .mockResolvedValueOnce(SAMPLE_ITEMIZED_MONTH)
      .mockResolvedValueOnce({
        ...SAMPLE_ITEMIZED_MONTH,
        period: 'week',
        total_amount: 45000,
        order_count: 1,
      });

    const runtime = createMockRuntime({ getItemizedStats });

    const { getByTestId, getByText } = await render(
      <AuthProvider runtime={runtime}>
        <LedgerProvider>
          <NotificationProvider>
            <StatsScreen />
          </NotificationProvider>
        </LedgerProvider>
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('itemized-stats-card')).toBeTruthy();
      expect(getByText('Bạn đã mua gì?')).toBeTruthy();
      expect(getByText('Chuột không dây Logitech')).toBeTruthy();
    });

    for (const label of Object.values(ITEM_CATEGORY_LABELS)) {
      expect(getByText(label)).toBeTruthy();
    }

    expect(getItemizedStats).toHaveBeenCalledWith(
      expect.objectContaining({ period: 'month' }),
      expect.anything()
    );

    fireEvent.press(getByTestId('itemized-period-week'));

    await waitFor(() => {
      expect(getItemizedStats).toHaveBeenCalledWith(
        expect.objectContaining({ period: 'week' }),
        expect.anything()
      );
    });
  });

  it('renders empty state when no confirmed Shopee orders exist in the selected period', async () => {
    const getItemizedStats = jest.fn().mockResolvedValue({
      ...SAMPLE_ITEMIZED_MONTH,
      total_amount: 0,
      total_items: 0,
      order_count: 0,
      categories: SAMPLE_ITEMIZED_MONTH.categories.map((c) => ({
        ...c,
        amount: 0,
        item_count: 0,
        percentage: 0,
      })),
      top_items: [],
    });

    const runtime = createMockRuntime({ getItemizedStats });

    const { getByTestId } = await render(
      <AuthProvider runtime={runtime}>
        <LedgerProvider>
          <NotificationProvider>
            <StatsScreen />
          </NotificationProvider>
        </LedgerProvider>
      </AuthProvider>
    );

    await waitFor(() => {
      expect(getByTestId('itemized-stats-empty')).toBeTruthy();
    });
  });
});
