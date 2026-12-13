import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';
import { StyleSheet } from 'react-native';
import { HomeAiHubSection } from '../src/components/dashboard/HomeAiHubSection';
import { LedgerProvider } from '../src/context/LedgerContext';

describe('HomeAiHubSection (Issue #161)', () => {
  it('renders 3-metric strip from LedgerProvider, AI tip card, and at most 3 recent transactions', async () => {
    await render(
      <LedgerProvider>
        <HomeAiHubSection />
      </LedgerProvider>
    );

    expect(screen.getByRole('header', { name: 'Trung tâm tài chính AI của bạn' })).toBeVisible();
    expect(screen.getByTestId('hub-metric-budget')).toHaveTextContent('4.500.000 ₫');
    expect(screen.getByTestId('hub-metric-spent')).toBeTruthy();
    expect(screen.getByTestId('hub-metric-piggy')).toHaveTextContent('1.250.000 ₫');
    expect(screen.getByText('MẸO HAY')).toBeVisible();
    expect(screen.getByText('Gợi ý từ AI')).toBeVisible();
    expect(screen.getByText('Giao dịch gần đây')).toBeVisible();
    expect(screen.getAllByTestId(/^hub-recent-tx-/)).toHaveLength(3);
  });

  it('shows empty state when transactions list is empty', async () => {
    await render(
      <LedgerProvider>
        <HomeAiHubSection transactionsOverride={[]} />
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
});
