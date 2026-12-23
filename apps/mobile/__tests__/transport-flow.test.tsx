import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import { Linking, Platform, StyleSheet } from 'react-native';
import RootLayout from '../app/_layout';
import TabsLayout from '../app/(tabs)/_layout';
import MenuScreen from '../app/(tabs)/index';
import StatsScreen from '../app/(tabs)/stats';
import SavingsScreen from '../app/(tabs)/savings';
import CaptureConfirmScreen from '../app/capture/confirm';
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

const mockSecureStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async (key: string) => mockSecureStore.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => {
    mockSecureStore.set(key, value);
  }),
  deleteItemAsync: jest.fn(async (key: string) => {
    mockSecureStore.delete(key);
  }),
}));

const mockRequestForegroundPermissions = jest.fn();
const mockGetCurrentPosition = jest.fn();
jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  requestForegroundPermissionsAsync: (...args: unknown[]) =>
    mockRequestForegroundPermissions(...args),
  getCurrentPositionAsync: (...args: unknown[]) => mockGetCurrentPosition(...args),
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
    summary: 'Quãng đường ngắn (1739 m, khoảng 23 phút): **Đi bộ** miễn phí (0 đ), giữ nguyên Safe-to-Spend 500.000 đ.',
    fallback_used: true,
    recommended_option_id: 'walk',
  },
  pricing_disclaimer:
    'Giá ước tính tham khảo theo biểu giá công khai; chưa bao gồm mã giảm giá cá nhân hoặc phụ phí tăng giá (surge) thực tế trên ứng dụng.',
  provider_mode: 'mock',
};

/** Coordinates are tucked away because places are normally chosen by name. */
async function showCoordinates(field: 'origin' | 'destination') {
  await fireEvent.press(await screen.findByTestId(`${field}-coordinates-toggle`));
}

function makeMockRuntime(
  recommendTransport: jest.Mock,
  overrides?: {
    autocompleteTransportPlaces?: jest.Mock;
    getTransportPlaceDetail?: jest.Mock;
    createTransaction?: jest.Mock;
  }
): CarentaRuntime {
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
    createTransaction: overrides?.createTransaction ?? jest.fn(async () => ({})),
    autocompleteTransportPlaces:
      overrides?.autocompleteTransportPlaces ??
      jest.fn(async () => ({ items: [], provider_mode: 'mock' as const })),
    getTransportPlaceDetail:
      overrides?.getTransportPlaceDetail ??
      jest.fn(async (refId: string) => ({
        ref_id: refId,
        name: 'ĐH KHTN CS1',
        address: '227 Nguyễn Văn Cừ, Q.5, TP.HCM',
        lat: 10.7629,
        lng: 106.6822,
      })),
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
  '(tabs)/index': MenuScreen,
  '(tabs)/stats': StatsScreen,
  '(tabs)/savings': SavingsScreen,
  'transport/index': TransportInputScreen,
  'transport/results': TransportResultsScreen,
  'capture/confirm': CaptureConfirmScreen,
};

describe('Transport Recommendation flow (#128)', () => {
  beforeEach(() => {
    mockSecureStore.clear();
    mockRequestForegroundPermissions.mockReset();
    mockGetCurrentPosition.mockReset();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('opens Tìm đường tiết kiệm from Home without changing 3-tab bar, submits, and renders walking results', async () => {
    const recommendTransport = jest.fn(async () => MOCK_RESPONSE);
    jest
      .spyOn(carentaRuntimeModule, 'createDefaultCarentaRuntime')
      .mockReturnValue(makeMockRuntime(recommendTransport));

    await renderRouter(routes, { initialUrl: '/stats' });

    // 3-tab bottom bar + floating + button
    expect(screen.getAllByRole('tab')).toHaveLength(3);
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

    // Gemini may mark words in bold; the marks themselves are never shown.
    const advice = within(screen.getByTestId('transport-recommendation-card'));
    expect(StyleSheet.flatten(advice.getByText('Đi bộ').props.style).fontWeight).toBe('700');
    expect(advice.queryByText(/\*\*/)).toBeNull();
    // A long route name must give way to the price instead of pushing it out of the card.
    const header = screen.getByTestId('transport-option-header-walk');
    expect(StyleSheet.flatten(header.props.style)).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' });
    expect(StyleSheet.flatten(screen.getByTestId('transport-option-title-walk').props.style)).toMatchObject({
      flexShrink: 1, minWidth: 0,
    });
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

  it('fills in the destination the assistant was given, and leaves an unknown place empty', async () => {
    jest.spyOn(carentaRuntimeModule, 'createDefaultCarentaRuntime').mockReturnValue(makeMockRuntime(jest.fn(async () => MOCK_RESPONSE)));
    const view = await renderRouter(routes, { initialUrl: '/transport?destination=' + encodeURIComponent('Sân bay Vũ Trụ') });
    expect(await screen.findByTestId('destination-selected')).toHaveTextContent('Chưa chọn địa điểm');
    await showCoordinates('destination');
    expect(screen.getByTestId('destination-lat-input').props.value).toBe('');
    await act(async () => view.unmount());

    await renderRouter(routes, { initialUrl: '/transport' });
    expect(await screen.findByTestId('destination-selected')).toHaveTextContent(/Đang chọn: Công viên 23\/9/);
    expect(screen.queryByTestId('destination-lat-input')).toBeNull();
    await showCoordinates('destination');
    expect(screen.getByTestId('destination-lat-input').props.value).not.toBe('');
  });

  it('rejects empty coordinate input instead of coercing to (0, 0)', async () => {
    const recommendTransport = jest.fn(async () => MOCK_RESPONSE);
    jest
      .spyOn(carentaRuntimeModule, 'createDefaultCarentaRuntime')
      .mockReturnValue(makeMockRuntime(recommendTransport));

    await renderRouter(routes, { initialUrl: '/transport' });

    await showCoordinates('origin');
    await fireEvent.changeText(screen.getByTestId('origin-lat-input'), '   ');
    await fireEvent.press(screen.getByTestId('transport-submit-button'));

    expect(await screen.findByTestId('transport-error-banner')).toBeVisible();
    expect(recommendTransport).not.toHaveBeenCalled();
  });

  it('debounces autocomplete by 400 ms, resolves selected suggestion via place detail, and supports retry on error', async () => {
    jest.useFakeTimers();
    const recommendTransport = jest.fn(async () => MOCK_RESPONSE);
    const autocompleteTransportPlaces = jest
      .fn()
      .mockRejectedValueOnce(new Error('Lỗi mạng tạm thời'))
      .mockResolvedValue({
        items: [
          {
            ref_id: 'auto:bt-1',
            name: 'Chợ Bến Thành',
            address: 'Lê Lợi, Quận 1, TP.HCM',
          },
        ],
        provider_mode: 'vietmap' as const,
      });
    const getTransportPlaceDetail = jest.fn(async () => ({
      ref_id: 'auto:bt-1',
      name: 'Chợ Bến Thành',
      address: 'Lê Lợi, Quận 1, TP.HCM',
      lat: 10.7725,
      lng: 106.698,
    }));

    jest
      .spyOn(carentaRuntimeModule, 'createDefaultCarentaRuntime')
      .mockReturnValue(
        makeMockRuntime(recommendTransport, {
          autocompleteTransportPlaces,
          getTransportPlaceDetail,
        })
      );

    await renderRouter(routes, { initialUrl: '/transport' });

    const searchInput = screen.getByTestId('origin-search-input');
    await fireEvent.changeText(searchInput, 'Bến Thành');

    // Before 400 ms, autocomplete has not fired
    await act(async () => {
      jest.advanceTimersByTime(300);
    });
    expect(autocompleteTransportPlaces).not.toHaveBeenCalled();

    // At 400 ms, autocomplete fires once and surfaces recoverable error + retry
    await act(async () => {
      jest.advanceTimersByTime(100);
    });
    await waitFor(() => {
      expect(autocompleteTransportPlaces).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByTestId('origin-search-retry')).toBeVisible();

    // Retry succeeds and renders suggestion; selecting it resolves coordinates via place detail
    await fireEvent.press(screen.getByTestId('origin-search-retry'));
    const suggestion = await screen.findByTestId('origin-suggestion-auto:bt-1');
    await fireEvent.press(suggestion);

    await waitFor(() => {
      expect(getTransportPlaceDetail).toHaveBeenCalledWith('auto:bt-1');
    });
    await showCoordinates('origin');
    expect(screen.getByTestId('origin-lat-input').props.value).toBe('10.7725');
    expect(screen.getByTestId('origin-lng-input').props.value).toBe('106.698');
  });

  it('submits urgent toggle and renders ride-hail comparison cards with [min, max] ranges, budget fit, and savings', async () => {
    const rideHailResponse: TransportRecommendResponse = {
      ...MOCK_RESPONSE,
      budget_context: {
        safe_to_spend_vnd: 25000,
        remaining_today_vnd: 25000,
        daily_budget_vnd: 25000,
        is_period_exhausted: false,
      },
      options: [
        {
          id: 'bebike',
          mode: 'ride_hail',
          provider: 'Be',
          title: 'BeBike',
          distance_meters: 5000,
          duration_minutes: 12,
          fare: { min_vnd: 28000, max_vnd: 30000, is_exact: false, currency: 'VND' },
          budget_fit: 'over_budget',
          budget_impact_percent: 120,
          savings_vs_fastest_vnd: 3000,
          badges: ['cheapest', 'fastest', 'recommended'],
          warnings: [],
          legs: [],
        },
        {
          id: 'grabbike',
          mode: 'ride_hail',
          provider: 'Grab',
          title: 'GrabBike',
          distance_meters: 5000,
          duration_minutes: 12,
          fare: { min_vnd: 30000, max_vnd: 33000, is_exact: false, currency: 'VND' },
          budget_fit: 'over_budget',
          budget_impact_percent: 132,
          savings_vs_fastest_vnd: 0,
          badges: [],
          warnings: [],
          legs: [],
        },
      ],
      recommendation: {
        summary: 'Gợi ý BeBike (~12 phút, ước tính 28.000 đ – 30.000 đ) so với Safe-to-Spend 25.000 đ.',
        fallback_used: true,
        recommended_option_id: 'bebike',
      },
    };
    const recommendTransport = jest.fn(async () => rideHailResponse);
    jest
      .spyOn(carentaRuntimeModule, 'createDefaultCarentaRuntime')
      .mockReturnValue(makeMockRuntime(recommendTransport));

    await renderRouter(routes, { initialUrl: '/transport' });

    await fireEvent(screen.getByTestId('transport-urgent-toggle'), 'valueChange', true);
    await fireEvent.press(screen.getByTestId('transport-submit-button'));

    await waitFor(() => {
      expect(recommendTransport).toHaveBeenCalledWith(
        expect.objectContaining({
          is_urgent: true,
        })
      );
    });

    expect(await screen.findByTestId('transport-option-card-bebike')).toBeVisible();
    expect(screen.getByTestId('transport-option-card-grabbike')).toBeVisible();
    expect(screen.getByText('28.000 ₫ – 30.000 ₫')).toBeVisible();
    expect(screen.getAllByText('Vượt hạn mức')).toHaveLength(2);
    expect(screen.getByText(/Tiết kiệm 3\.000 ₫/)).toBeVisible();
    expect(screen.getByTestId('transport-pricing-disclaimer')).toBeVisible();
  });

  it('submits commuter pass toggles and expands/collapses Transit Legs timeline and transit notice', async () => {
    const transitResponse: TransportRecommendResponse = {
      ...MOCK_RESPONSE,
      transit_notice: 'Ngoài giờ hoạt động của một số tuyến xe buýt.',
      options: [
        {
          id: 'bus_01_metro_m1',
          mode: 'metro',
          provider: 'Buýt 01 + Metro M1',
          title: 'Xe buýt 01 + Metro Tuyến 1',
          distance_meters: 8200,
          duration_minutes: 28,
          fare: { min_vnd: 9000, max_vnd: 9000, is_exact: true, currency: 'VND' },
          budget_fit: 'within_budget',
          budget_impact_percent: 2,
          savings_vs_fastest_vnd: 19000,
          badges: ['cheapest', 'recommended'],
          warnings: [],
          legs: [
            {
              mode: 'walk',
              instruction: 'Đi bộ 150 m đến trạm ĐH KHTN CS1',
              distance_meters: 150,
              duration_minutes: 2,
              route_code: null,
              from_stop: 'ĐH KHTN CS1',
              to_stop: 'Trạm ĐH KHTN CS1',
            },
            {
              mode: 'bus',
              instruction: 'Đi xe buýt 01 đến Bến Thành',
              distance_meters: 2500,
              duration_minutes: 10,
              route_code: '01',
              from_stop: 'Trạm ĐH KHTN CS1',
              to_stop: 'Bến Thành',
            },
            {
              mode: 'metro',
              instruction: 'Đi Metro M1 đến Ga Thảo Điền (5 trạm)',
              distance_meters: 5550,
              duration_minutes: 16,
              route_code: 'M1',
              from_stop: 'Ga Metro Bến Thành',
              to_stop: 'Ga Thảo Điền',
            },
          ],
        },
      ],
    };
    const recommendTransport = jest.fn(async () => transitResponse);
    jest
      .spyOn(carentaRuntimeModule, 'createDefaultCarentaRuntime')
      .mockReturnValue(makeMockRuntime(recommendTransport));

    await renderRouter(routes, { initialUrl: '/transport' });

    await fireEvent(screen.getByTestId('transport-student-toggle'), 'valueChange', false);
    await fireEvent(screen.getByTestId('transport-bus-pass-toggle'), 'valueChange', true);
    await fireEvent(screen.getByTestId('transport-metro-pass-toggle'), 'valueChange', true);
    await fireEvent.press(screen.getByTestId('transport-submit-button'));

    await waitFor(() => {
      expect(recommendTransport).toHaveBeenCalledWith(
        expect.objectContaining({
          is_student: false,
          has_bus_monthly_pass: true,
          has_metro_monthly_pass: true,
        })
      );
    });

    expect(await screen.findByTestId('transport-transit-notice')).toBeVisible();
    expect(screen.queryByTestId('transport-legs-timeline-bus_01_metro_m1')).toBeNull();

    await fireEvent.press(screen.getByTestId('transport-legs-toggle-bus_01_metro_m1'));
    expect(await screen.findByTestId('transport-legs-timeline-bus_01_metro_m1')).toBeVisible();
    expect(screen.getByText('Đi xe buýt 01 đến Bến Thành')).toBeVisible();
    expect(screen.getByText('Đi Metro M1 đến Ga Thảo Điền (5 trạm)')).toBeVisible();

    await fireEvent.press(screen.getByTestId('transport-legs-toggle-bus_01_metro_m1'));
    expect(screen.queryByTestId('transport-legs-timeline-bus_01_metro_m1')).toBeNull();
  });

  it('marks a single fare that is only an estimate', async () => {
    const [option] = MOCK_RESPONSE.options;
    const fare = (id: string, is_exact: boolean) => ({
      ...option, id, title: id, fare: { min_vnd: 15000, max_vnd: 15000, is_exact, currency: 'VND' as const },
    });
    jest
      .spyOn(carentaRuntimeModule, 'createDefaultCarentaRuntime')
      .mockReturnValue(makeMockRuntime(jest.fn(async () => ({ ...MOCK_RESPONSE, options: [fare('exact', true), fare('estimate', false)] }))));
    await renderRouter(routes, { initialUrl: '/transport' });
    await fireEvent.press(screen.getByTestId('transport-submit-button'));
    expect(await screen.findByTestId('transport-option-header-exact')).toHaveTextContent(/(?<!~)15\.000 ₫$/);
    expect(screen.getByTestId('transport-option-header-estimate')).toHaveTextContent(/~15\.000 ₫$/);
  });

  it('credits OpenStreetMap for the bus data and opens its copyright page', async () => {
    jest
      .spyOn(carentaRuntimeModule, 'createDefaultCarentaRuntime')
      .mockReturnValue(makeMockRuntime(jest.fn(async () => MOCK_RESPONSE)));
    const openUrlSpy = jest.spyOn(Linking, 'openURL').mockResolvedValueOnce(undefined);

    await renderRouter(routes, { initialUrl: '/transport' });
    await fireEvent.press(screen.getByTestId('transport-submit-button'));

    const credit = await screen.findByTestId('transport-map-source');
    expect(screen.getByText(/© OpenStreetMap contributors/)).toBeVisible();
    await fireEvent.press(credit);
    expect(openUrlSpy).toHaveBeenCalledWith('https://www.openstreetmap.org/copyright');

    openUrlSpy.mockRejectedValueOnce(new Error('no browser'));
    await fireEvent.press(credit);
    expect(await screen.findByTestId('transport-handoff-notice')).toBeVisible();
  });

  it('displays Trợ lý AI badge when fallback_used is false and Mẫu chuẩn when true', async () => {
    const aiResponse: TransportRecommendResponse = {
      ...MOCK_RESPONSE,
      recommendation: {
        summary: 'Đi bộ giúp giữ nguyên 500.000 đ Safe-to-Spend hôm nay.',
        fallback_used: false,
        recommended_option_id: 'walk',
      },
    };
    const recommendTransport = jest
      .fn()
      .mockResolvedValueOnce(aiResponse)
      .mockResolvedValueOnce(MOCK_RESPONSE);
    jest
      .spyOn(carentaRuntimeModule, 'createDefaultCarentaRuntime')
      .mockReturnValue(makeMockRuntime(recommendTransport));

    await renderRouter(routes, { initialUrl: '/transport' });
    await fireEvent.press(screen.getByTestId('transport-submit-button'));
    expect(await screen.findByTestId('transport-recommendation-badge')).toHaveTextContent('Trợ lý AI');

    await fireEvent.press(screen.getByTestId('transport-results-back'));
    await fireEvent.press(await screen.findByTestId('transport-submit-button'));
    expect(await screen.findByTestId('transport-recommendation-badge')).toHaveTextContent('Mẫu chuẩn');
  });

  it('fills origin from GPS when granted and degrades to a non-blocking notice when denied (#133)', async () => {
    const recommendTransport = jest.fn(async () => MOCK_RESPONSE);
    jest
      .spyOn(carentaRuntimeModule, 'createDefaultCarentaRuntime')
      .mockReturnValue(makeMockRuntime(recommendTransport));

    mockRequestForegroundPermissions.mockResolvedValueOnce({ status: 'granted' });
    mockGetCurrentPosition.mockResolvedValueOnce({
      coords: { latitude: 10.7755, longitude: 106.7011 },
    });

    await renderRouter(routes, { initialUrl: '/transport' });

    await showCoordinates('origin');
    await fireEvent.press(screen.getByTestId('origin-gps-button'));
    await waitFor(() => {
      expect(screen.getByTestId('origin-lat-input').props.value).toBe('10.7755');
    });
    expect(screen.getByTestId('origin-lng-input').props.value).toBe('106.7011');

    // Denied: manual flow stays available and submit still works
    mockRequestForegroundPermissions.mockResolvedValueOnce({ status: 'denied' });
    await fireEvent.press(screen.getByTestId('origin-gps-button'));
    expect(await screen.findByTestId('origin-gps-notice')).toBeVisible();

    await fireEvent.press(screen.getByTestId('transport-submit-button'));
    await waitFor(() => {
      expect(recommendTransport).toHaveBeenCalledTimes(1);
    });
  });

  it('adds, edits, fills from, deletes, and caps saved places at 5 (#133)', async () => {
    jest
      .spyOn(carentaRuntimeModule, 'createDefaultCarentaRuntime')
      .mockReturnValue(makeMockRuntime(jest.fn(async () => MOCK_RESPONSE)));

    await renderRouter(routes, { initialUrl: '/transport' });

    await showCoordinates('origin');
    await showCoordinates('destination');
    // Save the current origin as "Trường"
    await fireEvent.changeText(screen.getByTestId('saved-place-label-input'), 'Trường');
    await fireEvent.press(screen.getByTestId('saved-place-save-button'));
    expect(await screen.findByTestId('saved-place-origin-place-1')).toBeVisible();
    expect(screen.getByText('Trường')).toBeVisible();

    // Tap to fill destination with the saved place coordinates
    await fireEvent.press(screen.getByTestId('saved-place-dest-place-1'));
    expect(screen.getByTestId('destination-lat-input').props.value).toBe('10.7629');
    expect(screen.getByTestId('destination-lng-input').props.value).toBe('106.6822');

    // Edit label while origin has different coords; saved coords must be preserved
    await fireEvent.changeText(screen.getByTestId('origin-lat-input'), '10.8000');
    await fireEvent.press(screen.getByTestId('saved-place-edit-place-1'));
    await fireEvent.changeText(screen.getByTestId('saved-place-label-input'), 'Trường KHTN');
    await fireEvent.press(screen.getByTestId('saved-place-save-button'));
    expect(await screen.findByText('Trường KHTN')).toBeVisible();
    expect(screen.queryByTestId('saved-place-origin-place-2')).toBeNull();

    // Tap to fill origin with the saved place (verifying preserved coords)
    await fireEvent.press(screen.getByTestId('saved-place-origin-place-1'));
    expect(screen.getByTestId('origin-lat-input').props.value).toBe('10.7629');
    expect(screen.getByTestId('origin-lng-input').props.value).toBe('106.6822');

    // Delete
    await fireEvent.press(screen.getByTestId('saved-place-delete-place-1'));
    await waitFor(() => {
      expect(screen.queryByTestId('saved-place-origin-place-1')).toBeNull();
    });

    // Cap at 5
    for (const label of ['A', 'B', 'C', 'D', 'E', 'F']) {
      await fireEvent.changeText(screen.getByTestId('saved-place-label-input'), label);
      await fireEvent.press(screen.getByTestId('saved-place-save-button'));
    }
    expect(await screen.findByTestId('saved-places-limit-notice')).toBeVisible();
    expect(screen.queryByText('F')).toBeNull();
    expect(screen.getAllByTestId(/^saved-place-origin-/)).toHaveLength(5);
  });

  it('persists student and monthly-pass toggle defaults across remounts (#133)', async () => {
    jest
      .spyOn(carentaRuntimeModule, 'createDefaultCarentaRuntime')
      .mockReturnValue(makeMockRuntime(jest.fn(async () => MOCK_RESPONSE)));

    await renderRouter(routes, { initialUrl: '/transport' });
    await fireEvent(screen.getByTestId('transport-student-toggle'), 'valueChange', false);
    await fireEvent(screen.getByTestId('transport-bus-pass-toggle'), 'valueChange', true);
    await fireEvent(screen.getByTestId('transport-metro-pass-toggle'), 'valueChange', true);
    await waitFor(() => {
      expect(mockSecureStore.size).toBeGreaterThan(0);
    });
  });

  it('hydrates persisted student and monthly-pass toggle defaults on mount (#133)', async () => {
    mockSecureStore.set(
      'carenta.transport.commuterPrefs.v1',
      JSON.stringify({
        isStudent: false,
        hasBusMonthlyPass: true,
        hasMetroMonthlyPass: true,
      })
    );
    jest
      .spyOn(carentaRuntimeModule, 'createDefaultCarentaRuntime')
      .mockReturnValue(makeMockRuntime(jest.fn(async () => MOCK_RESPONSE)));

    await renderRouter(routes, { initialUrl: '/transport' });
    await waitFor(() => {
      expect(screen.getByTestId('transport-student-toggle').props.value).toBe(false);
    });
    expect(screen.getByTestId('transport-bus-pass-toggle').props.value).toBe(true);
    expect(screen.getByTestId('transport-metro-pass-toggle').props.value).toBe(true);
  });

  it('opens Google Maps Directions URLs with exact coordinates for walking and transit cards (#134)', async () => {
    const transitAndWalkResponse: TransportRecommendResponse = {
      ...MOCK_RESPONSE,
      options: [
        ...MOCK_RESPONSE.options,
        {
          id: 'bus_01_metro_m1',
          mode: 'metro',
          provider: 'Buýt 01 + Metro M1',
          title: 'Xe buýt 01 + Metro Tuyến 1',
          distance_meters: 8200,
          duration_minutes: 28,
          fare: { min_vnd: 9000, max_vnd: 9000, is_exact: true, currency: 'VND' },
          budget_fit: 'within_budget',
          budget_impact_percent: 2,
          savings_vs_fastest_vnd: 19000,
          badges: ['cheapest'],
          warnings: [],
          legs: [],
        },
      ],
    };
    const recommendTransport = jest.fn(async () => transitAndWalkResponse);
    jest
      .spyOn(carentaRuntimeModule, 'createDefaultCarentaRuntime')
      .mockReturnValue(makeMockRuntime(recommendTransport));
    const openUrlSpy = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);

    await renderRouter(routes, { initialUrl: '/transport' });
    await fireEvent.press(screen.getByTestId('transport-submit-button'));
    expect(await screen.findByTestId('transport-action-open-walk')).toBeVisible();

    await fireEvent.press(screen.getByTestId('transport-action-open-walk'));
    await waitFor(() => {
      expect(openUrlSpy).toHaveBeenCalledWith(
        'https://www.google.com/maps/dir/?api=1&origin=10.7629,106.6822&destination=10.7689,106.6928&travelmode=walking'
      );
    });

    await fireEvent.press(screen.getByTestId('transport-action-open-bus_01_metro_m1'));
    await waitFor(() => {
      expect(openUrlSpy).toHaveBeenCalledWith(
        'https://www.google.com/maps/dir/?api=1&origin=10.7629,106.6822&destination=10.7689,106.6928&travelmode=transit'
      );
    });
  });

  it('launches ride-hail deep links without canOpenURL and falls back to store URLs on failure (#134)', async () => {
    const rideHailResponse: TransportRecommendResponse = {
      ...MOCK_RESPONSE,
      options: [
        {
          id: 'grabbike',
          mode: 'ride_hail',
          provider: 'Grab',
          title: 'GrabBike',
          distance_meters: 5000,
          duration_minutes: 12,
          fare: { min_vnd: 30000, max_vnd: 33000, is_exact: false, currency: 'VND' },
          budget_fit: 'within_budget',
          budget_impact_percent: 6,
          savings_vs_fastest_vnd: 0,
          badges: ['fastest'],
          warnings: [],
          legs: [],
        },
        {
          id: 'bebike',
          mode: 'ride_hail',
          provider: 'Be',
          title: 'BeBike',
          distance_meters: 5000,
          duration_minutes: 12,
          fare: { min_vnd: 28000, max_vnd: 30000, is_exact: false, currency: 'VND' },
          budget_fit: 'within_budget',
          budget_impact_percent: 6,
          savings_vs_fastest_vnd: 2000,
          badges: ['cheapest'],
          warnings: [],
          legs: [],
        },
        {
          id: 'xanh_sm_bike',
          mode: 'ride_hail',
          provider: 'Xanh SM',
          title: 'Xanh SM Bike',
          distance_meters: 5000,
          duration_minutes: 13,
          fare: { min_vnd: 29000, max_vnd: 31000, is_exact: false, currency: 'VND' },
          budget_fit: 'within_budget',
          budget_impact_percent: 6,
          savings_vs_fastest_vnd: 1000,
          badges: [],
          warnings: [],
          legs: [],
        },
      ],
    };
    const recommendTransport = jest.fn(async () => rideHailResponse);
    jest
      .spyOn(carentaRuntimeModule, 'createDefaultCarentaRuntime')
      .mockReturnValue(makeMockRuntime(recommendTransport));

    const canOpenSpy = jest.spyOn(Linking, 'canOpenURL');
    const openUrlSpy = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);

    await renderRouter(routes, { initialUrl: '/transport' });
    await fireEvent.press(screen.getByTestId('transport-submit-button'));
    expect(await screen.findByTestId('transport-action-open-grabbike')).toBeVisible();

    // Direct launcher succeeds without calling canOpenURL
    await fireEvent.press(screen.getByTestId('transport-action-open-grabbike'));
    await waitFor(() => {
      expect(openUrlSpy).toHaveBeenCalledWith('grab://open');
    });
    expect(canOpenSpy).not.toHaveBeenCalled();

    // BeBike launcher fails on both schemes -> falls back to Google Play on android
    const originalOs = Platform.OS;
    try {
      Platform.OS = 'android';
      openUrlSpy
        .mockRejectedValueOnce(new Error('not installed'))
        .mockRejectedValueOnce(new Error('not installed'))
        .mockResolvedValueOnce(undefined);
      await fireEvent.press(screen.getByTestId('transport-action-open-bebike'));
      await waitFor(() => {
        expect(openUrlSpy).toHaveBeenCalledWith(
          'https://play.google.com/store/apps/details?id=xyz.be.customer'
        );
      });

      // Xanh SM launcher fails -> falls back to App Store on ios
      Platform.OS = 'ios';
      openUrlSpy
        .mockRejectedValueOnce(new Error('not installed'))
        .mockResolvedValueOnce(undefined);
      await fireEvent.press(screen.getByTestId('transport-action-open-xanh_sm_bike'));
      await waitFor(() => {
        expect(openUrlSpy).toHaveBeenCalledWith('https://apps.apple.com/app/id6444385703');
      });
    } finally {
      Platform.OS = originalOs;
    }
    expect(canOpenSpy).not.toHaveBeenCalled();
  });

  it('hands off ride-hail and transit logging to explicit confirmation without silent Safe-to-Spend writes (#134)', async () => {
    const loggableResponse: TransportRecommendResponse = {
      ...MOCK_RESPONSE,
      options: [
        {
          id: 'bebike',
          mode: 'ride_hail',
          provider: 'Be',
          title: 'BeBike',
          distance_meters: 5000,
          duration_minutes: 12,
          fare: { min_vnd: 28000, max_vnd: 30000, is_exact: false, currency: 'VND' },
          budget_fit: 'within_budget',
          budget_impact_percent: 6,
          savings_vs_fastest_vnd: 0,
          badges: ['cheapest'],
          warnings: [],
          legs: [],
        },
        {
          id: 'bus_01',
          mode: 'bus',
          provider: 'Xe buýt 01',
          title: 'Xe buýt tuyến 01',
          distance_meters: 5200,
          duration_minutes: 25,
          fare: { min_vnd: 3000, max_vnd: 3000, is_exact: true, currency: 'VND' },
          budget_fit: 'within_budget',
          budget_impact_percent: 1,
          savings_vs_fastest_vnd: 0,
          badges: [],
          warnings: [],
          legs: [],
        },
      ],
    };
    const recommendTransport = jest.fn(async () => loggableResponse);
    const createTransaction = jest.fn(async () => ({}));
    jest
      .spyOn(carentaRuntimeModule, 'createDefaultCarentaRuntime')
      .mockReturnValue(makeMockRuntime(recommendTransport, { createTransaction }));

    await renderRouter(routes, { initialUrl: '/transport' });
    await fireEvent.press(screen.getByTestId('transport-submit-button'));
    expect(await screen.findByTestId('transport-action-log-bebike')).toHaveTextContent('Ghi chi tiêu');
    expect(screen.getByTestId('transport-action-log-bus_01')).toHaveTextContent('Ghi vé');

    // Tapping "Ghi chi tiêu" opens explicit confirmation screen without creating a transaction
    await fireEvent.press(screen.getByTestId('transport-action-log-bebike'));
    expect(await screen.findByTestId('ai-confirmation-card')).toBeVisible();
    expect(screen.getByTestId('ai-confirm-amount')).toHaveTextContent('28.000 ₫');
    expect(screen.getByText('Di chuyển')).toBeVisible();
    expect(createTransaction).not.toHaveBeenCalled();

    // Cancelling returns cleanly without creating a transaction
    await fireEvent.press(screen.getByTestId('ai-confirm-cancel-button'));
    expect(createTransaction).not.toHaveBeenCalled();
  });

  it('hands off transit ticket logging ("Ghi vé") to explicit confirmation without silent writes (#134)', async () => {
    const busResponse: TransportRecommendResponse = {
      ...MOCK_RESPONSE,
      options: [
        {
          id: 'bus_01',
          mode: 'bus',
          provider: 'Xe buýt 01',
          title: 'Xe buýt tuyến 01',
          distance_meters: 5200,
          duration_minutes: 25,
          fare: { min_vnd: 3000, max_vnd: 3000, is_exact: true, currency: 'VND' },
          budget_fit: 'within_budget',
          budget_impact_percent: 1,
          savings_vs_fastest_vnd: 0,
          badges: [],
          warnings: [],
          legs: [],
        },
      ],
    };
    const recommendTransport = jest.fn(async () => busResponse);
    const createTransaction = jest.fn(async () => ({}));
    jest
      .spyOn(carentaRuntimeModule, 'createDefaultCarentaRuntime')
      .mockReturnValue(makeMockRuntime(recommendTransport, { createTransaction }));

    await renderRouter(routes, { initialUrl: '/transport' });
    await fireEvent.press(screen.getByTestId('transport-submit-button'));
    await fireEvent.press(await screen.findByTestId('transport-action-log-bus_01'));
    expect(await screen.findByTestId('ai-confirmation-card')).toBeVisible();
    expect(screen.getByTestId('ai-confirm-amount')).toHaveTextContent('3.000 ₫');
    expect(screen.getByText('Di chuyển')).toBeVisible();
    expect(createTransaction).not.toHaveBeenCalled();
  });
});
