import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import RootLayout from '../app/_layout';
import TabsLayout from '../app/(tabs)/_layout';
import StatsScreen from '../app/(tabs)/index';
import SavingsScreen from '../app/(tabs)/savings';
import TransportInputScreen from '../app/transport/index';
import TransportResultsScreen from '../app/transport/results';
import type { TransportRecommendResponse } from '../src/api/contracts';
import * as carentaRuntimeModule from '../src/runtime/carentaRuntime';
import type { CarentaApiClient, CarentaRuntime } from '../src/runtime/carentaRuntime';

jest.mock('expo-notifications', () => ({
  useLastNotificationResponse: jest.fn(() => null),
  clearLastNotificationResponse: jest.fn(),
  cancelScheduledNotificationAsync: jest.fn(async () => {}),
}));

const MOCK_RESPONSE: TransportRecommendResponse = {
  origin: { lat: 10.7629, lng: 106.6822, label: 'ĐH KHTN CS1' },
  destination: { lat: 10.7689, lng: 106.6928, label: 'Công viên 23/9' },
  straight_line_distance_meters: 1338,
  budget_context: {
    safe_to_spend_vnd: 500000,
    remaining_today_vnd: 50000,
    daily_budget_vnd: 50000,
    is_period_exhausted: false,
  },
  options: [
    {
      id: 'walk',
      mode: 'walk',
      provider: 'Đi bộ',
      title: 'Đi bộ',
      distance_meters: 1739,
      duration_minutes: 23,
      fare: {
        min_vnd: 0,
        max_vnd: 0,
        is_exact: true,
        currency: 'VND',
      },
      budget_fit: 'within_budget',
      budget_impact_percent: 0,
      savings_vs_fastest_vnd: 0,
      badges: ['cheapest', 'fastest', 'recommended'],
      warnings: ['Trời đang mưa, đi bộ có thể bất tiện; cân nhắc áo mưa hoặc phương tiện có mái che.'],
      legs: [
        {
          mode: 'walk',
          instruction: 'Đi bộ khoảng 1739 m đến Công viên 23/9',
          distance_meters: 1739,
          duration_minutes: 23,
          route_code: null,
          from_stop: 'ĐH KHTN CS1',
          to_stop: 'Công viên 23/9',
        },
      ],
    },
  ],
  recommendation: {
    summary: 'Quãng đường ngắn (1739 m, khoảng 23 phút): Đi bộ miễn phí (0 đ), giữ nguyên Safe-to-Spend 500.000 đ.',
    fallback_used: true,
    recommended_option_id: 'walk',
  },
  pricing_disclaimer:
    'Giá ước tính tham khảo theo biểu giá công khai; chưa bao gồm mã giảm giá cá nhân hoặc phụ phí tăng giá (surge) thực tế trên ứng dụng.',
  provider_mode: 'mock',
};

function makeMockRuntime(recommendTransport: jest.Mock): CarentaRuntime {
  const apiClient = {
    checkHealth: jest.fn(async () => ({ status: 'ok' as const, service: 'carenta-api' as const })),
    getBudgetSummary: jest.fn(async () => ({
      data: {
        cash: 500000,
        total_income: 0,
        total_expense: 0,
        unpaid_commitments: 0,
        savings_allocated: 0,
        savings_reserved: 0,
        protected: 0,
        safe_to_spend: 500000,
        funding_shortfall: 0,
        days_remaining: 10,
        daily_budget: 50000,
        spent_today: 0,
        remaining_today: 50000,
        is_overspent_today: false,
        overspent_amount_today: 0,
        subsequent_daily_budget: 50000,
        is_period_exhausted: false,
        engine: 'deterministic_zero_llm_math',
      },
      fromCache: false as const,
    })),
    listTransactions: jest.fn(async () => ({
      data: { items: [], total: 0, total_income: 0, total_expense: 0 },
      fromCache: false as const,
    })),
    getHabitSuggestion: jest.fn(async () => ({ suggestion: null })),
    getAssistantSnapshot: jest.fn(),
    listProactiveTriggers: jest.fn(async () => ({
      data: { items: [], total: 0 },
      fromCache: false as const,
    })),
    recommendTransport,
  } as unknown as CarentaApiClient;

  const snapshot = {
    status: 'local_dev' as const,
    student: null,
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

const routes = {
  _layout: RootLayout,
  '(tabs)/_layout': TabsLayout,
  '(tabs)/index': StatsScreen,
  '(tabs)/savings': SavingsScreen,
  'transport/index': TransportInputScreen,
  'transport/results': TransportResultsScreen,
};

describe('Transport Recommendation flow (#128)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('opens Tìm đường tiết kiệm from Home without changing 3-tab bar, submits, and renders walking results', async () => {
    const recommendTransport = jest.fn(async () => MOCK_RESPONSE);
    jest
      .spyOn(carentaRuntimeModule, 'createDefaultCarentaRuntime')
      .mockReturnValue(makeMockRuntime(recommendTransport));

    await renderRouter(routes, { initialUrl: '/' });

    // 3-tab bottom bar remains untouched (2 tab routes + center + button)
    expect(screen.getAllByRole('tab')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Thêm giao dịch' })).toBeTruthy();

    const quickAction = screen.getByRole('button', { name: 'Tìm đường tiết kiệm' });
    expect(quickAction).toBeVisible();
    await fireEvent.press(quickAction);

    // Arrives on route input screen
    expect(await screen.findByTestId('transport-submit-button')).toBeVisible();

    // Toggle rain and submit default < 2 km preset pair
    await fireEvent(screen.getByTestId('transport-rain-toggle'), 'valueChange', true);
    await fireEvent.press(screen.getByTestId('transport-submit-button'));

    await waitFor(() => {
      expect(recommendTransport).toHaveBeenCalledTimes(1);
    });
    expect(recommendTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        origin: expect.objectContaining({ lat: 10.7629, lng: 106.6822 }),
        destination: expect.objectContaining({ lat: 10.7689, lng: 106.6928 }),
        is_raining: true,
      })
    );

    // Results screen renders Safe-to-Spend, walking card, recommendation, and disclaimer
    expect(await screen.findByTestId('transport-recommendation-card')).toBeVisible();
    expect(screen.getByText(/500\.000\s*₫/)).toBeVisible();
    expect(screen.getByTestId('transport-option-card-walk')).toBeVisible();
    expect(screen.getByText('0 ₫')).toBeVisible();
    expect(screen.getByText('1739 m · 23 phút')).toBeVisible();
    expect(screen.getByText('Trong hạn mức')).toBeVisible();
    expect(screen.getByText(/Trời đang mưa/)).toBeVisible();
    expect(screen.getByTestId('transport-pricing-disclaimer')).toBeVisible();

    // Back navigation returns cleanly to input screen
    await fireEvent.press(screen.getByTestId('transport-results-back'));
    expect(await screen.findByTestId('transport-submit-button')).toBeVisible();
  });

  it('shows a recoverable error banner when recommendation request fails', async () => {
    const recommendTransport = jest.fn(async () => {
      throw new Error('Không thể kết nối máy chủ.');
    });
    jest
      .spyOn(carentaRuntimeModule, 'createDefaultCarentaRuntime')
      .mockReturnValue(makeMockRuntime(recommendTransport));

    await renderRouter(routes, { initialUrl: '/transport' });

    await fireEvent.press(screen.getByTestId('transport-submit-button'));
    expect(await screen.findByTestId('transport-error-banner')).toBeVisible();
    expect(screen.getByText(/Không thể kết nối máy chủ/)).toBeVisible();
  });

  it('rejects empty coordinate input instead of coercing to (0, 0)', async () => {
    const recommendTransport = jest.fn(async () => MOCK_RESPONSE);
    jest
      .spyOn(carentaRuntimeModule, 'createDefaultCarentaRuntime')
      .mockReturnValue(makeMockRuntime(recommendTransport));

    await renderRouter(routes, { initialUrl: '/transport' });

    await fireEvent.changeText(screen.getByTestId('origin-lat-input'), '   ');
    await fireEvent.press(screen.getByTestId('transport-submit-button'));

    expect(await screen.findByTestId('transport-error-banner')).toBeVisible();
    expect(recommendTransport).not.toHaveBeenCalled();
  });
});
