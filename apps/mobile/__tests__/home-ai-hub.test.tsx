import { fireEvent, render, screen } from '@testing-library/react-native';
import { renderRouter, waitFor } from 'expo-router/testing-library';
import React from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import RootLayout from '../app/_layout';
import TabsLayout from '../app/(tabs)/_layout';
import MenuScreen from '../app/(tabs)/index';
import StatsScreen from '../app/(tabs)/stats';
import SavingsScreen from '../app/(tabs)/savings';
import TransactionsHistoryScreen from '../app/transactions';
import { GreetingHeader } from '../src/components/dashboard/GreetingHeader';
import { HomeAiHubSection } from '../src/components/dashboard/HomeAiHubSection';
import { LedgerProvider, useLedger } from '../src/context/LedgerContext';
import * as goalModule from '../src/savings/goal';
import { type Transaction } from '../src/types/transaction';

jest.mock('expo-notifications', () => ({
  useLastNotificationResponse: jest.fn(() => null),
  clearLastNotificationResponse: jest.fn(),
  cancelScheduledNotificationAsync: jest.fn(async () => {}),
}));

describe('HomeAiHubSection (Issue #161)', () => {
  it('renders 3-metric strip with 0 ₫ no-goal fallback (no fabricated 68% or 1.25M) and recent transactions', async () => {
    await render(
      <LedgerProvider>
        <HomeAiHubSection />
      </LedgerProvider>
    );

    expect(screen.getByRole('header', { name: 'Trung tâm tài chính AI của bạn' })).toBeVisible();
    expect(screen.getByTestId('hub-metric-budget')).toHaveTextContent('280.000 ₫');
    expect(screen.getByTestId('hub-metric-spent')).toBeTruthy();
    expect(screen.getByTestId('hub-metric-piggy')).toHaveTextContent('0 ₫');
    expect(screen.queryByText(/68%/)).toBeNull();
    expect(screen.queryByText(/1\.250\.000 ₫/)).toBeNull();
    expect(screen.getByText('MẸO HAY')).toBeVisible();
    expect(screen.getByText('Gợi ý từ AI')).toBeVisible();
    expect(screen.getByText('Giao dịch gần đây')).toBeVisible();
    expect(screen.getAllByTestId(/^hub-recent-tx-/)).toHaveLength(3);
  });

  it('masks hub-metric-budget when toggle-balance-visibility hides balance', async () => {
    await render(
      <LedgerProvider>
        <GreetingHeader />
        <HomeAiHubSection />
      </LedgerProvider>
    );

    expect(screen.getByTestId('hub-metric-budget')).toHaveTextContent('280.000 ₫');
    await fireEvent.press(screen.getByTestId('toggle-balance-visibility'));
    expect(screen.getByTestId('hub-metric-budget')).toHaveTextContent('•••••••• ₫');
  });

  it('sorts recent transactions descending by (date, createdAt) and includes income entries', async () => {
    const sampleTx: Transaction[] = [
      {
        id: 'old-exp',
        amount: 25_000,
        categoryId: 'food',
        note: 'Bánh mì cũ',
        date: '2026-12-01',
        time: '07:00',
        createdAt: '2026-12-01T07:00:00Z',
      },
      {
        id: 'mid-exp',
        amount: 50_000,
        categoryId: 'transport',
        note: 'Grab Bike',
        date: '2026-12-10',
        time: '09:00',
        createdAt: '2026-12-10T09:00:00Z',
      },
      {
        id: 'new-inc',
        amount: 1_500_000,
        kind: 'income',
        categoryId: 'other',
        note: 'Thưởng dự án',
        date: '2026-12-15',
        time: '18:00',
        createdAt: '2026-12-15T18:00:00Z',
      },
      {
        id: 'new-exp',
        amount: 40_000,
        categoryId: 'food',
        note: 'Cà phê tối',
        date: '2026-12-15',
        time: '19:00',
        createdAt: '2026-12-15T19:00:00Z',
      },
    ];

    await render(
      <LedgerProvider initialTransactions={sampleTx} initialDate="2026-12-15">
        <HomeAiHubSection />
      </LedgerProvider>
    );

    const renderedRows = screen.getAllByTestId(/^hub-recent-tx-/);
    expect(renderedRows.map((node) => node.props.testID)).toEqual([
      'hub-recent-tx-new-exp',
      'hub-recent-tx-new-inc',
      'hub-recent-tx-mid-exp',
    ]);
    expect(screen.getByText('+1.500.000 ₫')).toBeVisible();
    expect(screen.getByText('−40.000 ₫')).toBeVisible();
    expect(screen.queryByTestId('hub-recent-tx-old-exp')).toBeNull();
  });

  it('computes live goal percentage in tip card when onboardingProfile is set', async () => {
    function ApplyGoalHarness() {
      const { applyOnboardingProfile } = useLedger();
      return (
        <Pressable
          testID="apply-hub-goal"
          onPress={() => {
            void applyOnboardingProfile({
              monthlyAllowanceVnd: 5_000_000,
              commitments: [],
              goal: {
                title: 'Laptop học tập',
                targetVnd: 10_000_000,
                initialSavedVnd: 4_000_000,
                deadline: '2027-06-01',
              },
              completedAt: '2026-12-15T00:00:00Z',
            });
          }}
        >
          <Text>Apply</Text>
        </Pressable>
      );
    }

    await render(
      <LedgerProvider>
        <ApplyGoalHarness />
        <HomeAiHubSection />
      </LedgerProvider>
    );

    await fireEvent.press(screen.getByTestId('apply-hub-goal'));
    expect(screen.getByTestId('hub-metric-piggy')).toHaveTextContent('4.000.000 ₫');
    expect(screen.getByText(/Laptop học tập.*40%/)).toBeVisible();
  });

  it('shows the remaining daily allowance after today\'s spending (233,355 - 79,000 = 154,355)', async () => {
    const todaySpy = jest.spyOn(goalModule, 'todayInVietnam').mockReturnValue('2024-07-01');
    const todayTransactions: Transaction[] = [
      {
        id: 'spent-today',
        amount: 79_000,
        categoryId: 'food',
        note: 'Ăn uống hôm nay',
        date: '2024-07-01',
        time: '09:00',
        createdAt: '2024-07-01T02:00:00.000Z',
      },
    ];
    function BudgetSetupHarness() {
      const { applyOnboardingProfile } = useLedger();
      return (
        <Pressable
          testID="apply-daily-allowance"
          onPress={() => {
            void applyOnboardingProfile(
              {
                monthlyAllowanceVnd: 7_155_017, // left after today's 79,000; (7,155,017 + 79,000) / 31 days -> 233,355 VND/day
                commitments: [],
                goal: {
                  title: 'Quỹ kiểm tra',
                  targetVnd: 0,
                  initialSavedVnd: 0,
                  deadline: '2025-01-01',
                },
                completedAt: '2024-07-01T00:00:00.000Z',
              },
              '2024-07-01'
            );
          }}
        >
          <Text>Thiết lập</Text>
        </Pressable>
      );
    }

    try {
      await render(
        <LedgerProvider initialDate="2024-07-01" initialTransactions={todayTransactions}>
          <BudgetSetupHarness />
          <HomeAiHubSection />
        </LedgerProvider>
      );

      await fireEvent.press(screen.getByTestId('apply-daily-allowance'));
      expect(screen.getByText('Ngân sách trong ngày')).toBeVisible();
      expect(screen.getByTestId('hub-metric-spent')).toHaveTextContent('79.000 ₫');
      expect(screen.getByTestId('hub-metric-budget')).toHaveTextContent('154.355 ₫');
    } finally {
      todaySpy.mockRestore();
    }
  });

  it('shows empty state when LedgerProvider has empty initialTransactions', async () => {
    await render(
      <LedgerProvider initialTransactions={[]}>
        <HomeAiHubSection />
      </LedgerProvider>
    );

    expect(screen.getByTestId('hub-recent-empty')).toBeVisible();
    expect(screen.queryAllByTestId(/^hub-recent-tx-/)).toHaveLength(0);
  });

  it('invokes ask-AI, all 4 quick-action callbacks, and both Xem tất cả actions', async () => {
    const onAskAiPress = jest.fn();
    const onScanReceiptPress = jest.fn();
    const onVoicePress = jest.fn();
    const onManualPress = jest.fn();
    const onTransportPress = jest.fn();
    const onSeeAllTipsPress = jest.fn();
    const onSeeAllTransactionsPress = jest.fn();

    await render(
      <LedgerProvider>
        <HomeAiHubSection
          onAskAiPress={onAskAiPress}
          onScanReceiptPress={onScanReceiptPress}
          onVoicePress={onVoicePress}
          onManualPress={onManualPress}
          onTransportPress={onTransportPress}
          onSeeAllTipsPress={onSeeAllTipsPress}
          onSeeAllTransactionsPress={onSeeAllTransactionsPress}
        />
      </LedgerProvider>
    );

    await fireEvent.press(screen.getByTestId('hub-ask-ai-button'));
    expect(onAskAiPress).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('hub-action-ocr'));
    expect(onScanReceiptPress).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('hub-action-voice'));
    expect(onVoicePress).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('hub-action-manual'));
    expect(onManualPress).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('hub-action-transport'));
    expect(onTransportPress).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('hub-tips-see-all'));
    expect(onSeeAllTipsPress).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('hub-recent-see-all'));
    expect(onSeeAllTransactionsPress).toHaveBeenCalledTimes(1);
  });

  it('meets >= 48dp minimum touch targets across interactive controls', async () => {
    await render(
      <LedgerProvider>
        <HomeAiHubSection />
      </LedgerProvider>
    );

    for (const testID of [
      'hub-ask-ai-button',
      'hub-action-ocr',
      'hub-action-voice',
      'hub-action-manual',
      'hub-action-transport',
      'hub-tips-see-all',
      'hub-recent-see-all',
    ]) {
      const style = StyleSheet.flatten(screen.getByTestId(testID).props.style);
      expect(style.minHeight).toBeGreaterThanOrEqual(48);
      expect(style.minWidth).toBeGreaterThanOrEqual(48);
    }
  });

  it('integrates the Menu tab while preserving Stats and Home action routes', async () => {
    await renderRouter(
      {
        _layout: RootLayout,
        '(tabs)/_layout': TabsLayout,
        '(tabs)/index': MenuScreen,
        '(tabs)/stats': StatsScreen,
        '(tabs)/savings': SavingsScreen,
        transactions: TransactionsHistoryScreen,
      },
      { initialUrl: '/' }
    );

    expect(screen.getByTestId('home-ai-hub-section')).toBeVisible();

    await fireEvent.press(screen.getByRole('tab', { name: 'Thống kê' }));
    expect(screen.getByTestId('greeting-header')).toBeVisible();
    expect(screen.getByTestId('view-detailed-calendar-button')).toBeVisible();
    expect(screen.getByTestId('view-reports-button')).toBeVisible();
    expect(screen.getByTestId('view-transactions-button')).toBeVisible();
    expect(screen.getByTestId('home-transport-quick-action')).toBeVisible();
    expect(screen.getByTestId('auto-capture-settings-button')).toBeVisible();

    await fireEvent.press(screen.getByRole('tab', { name: 'Menu' }));
    expect(screen.getByTestId('home-ai-hub-section')).toBeVisible();

    await fireEvent.press(screen.getByTestId('hub-recent-see-all'));
    await waitFor(() => {
      expect(screen.getByRole('header', { name: 'Lịch sử giao dịch' })).toBeVisible();
    });
  });
});
