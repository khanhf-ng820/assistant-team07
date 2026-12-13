import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';
import { StyleSheet } from 'react-native';
import { NotificationInboxScreen } from '../src/components/notifications/NotificationInboxScreen';
import { LedgerProvider } from '../src/context/LedgerContext';

describe('NotificationInboxScreen (Issue #158)', () => {
  it('renders grouped HÔM NAY and HÔM QUA sections with unread indicators', async () => {
    await render(
      <LedgerProvider>
        <NotificationInboxScreen />
      </LedgerProvider>
    );

    expect(screen.getByRole('header', { name: 'Thông báo' })).toBeVisible();
    expect(screen.getByText('HÔM NAY')).toBeVisible();
    expect(screen.getByText('HÔM QUA')).toBeVisible();
    expect(screen.getByText('Trợ lý AI')).toBeVisible();
    expect(screen.getByText('Cảnh báo chi tiêu')).toBeVisible();
    expect(screen.getByText('Mục tiêu Heo đất')).toBeVisible();
    expect(screen.getByText('Ghi chú tự động')).toBeVisible();
    expect(screen.getByText('Nhắc nhở')).toBeVisible();
    expect(screen.getByTestId('notification-unread-dot-notif-ai-summary')).toBeTruthy();
    expect(screen.getByTestId('notification-unread-dot-notif-budget-alert')).toBeTruthy();
  });

  it('filters notifications across Chưa đọc, Giao dịch, and AI tabs', async () => {
    await render(
      <LedgerProvider>
        <NotificationInboxScreen />
      </LedgerProvider>
    );

    await fireEvent.press(screen.getByTestId('notifications-filter-unread'));
    expect(screen.getByText('Trợ lý AI')).toBeVisible();
    expect(screen.getByText('Cảnh báo chi tiêu')).toBeVisible();
    expect(screen.queryByText('Ghi chú tự động')).toBeNull();

    await fireEvent.press(screen.getByTestId('notifications-filter-transaction'));
    expect(screen.getByText('Cảnh báo chi tiêu')).toBeVisible();
    expect(screen.getByText('Ghi chú tự động')).toBeVisible();
    expect(screen.queryByText('Mục tiêu Heo đất')).toBeNull();

    await fireEvent.press(screen.getByTestId('notifications-filter-ai'));
    expect(screen.getByText('Trợ lý AI')).toBeVisible();
    expect(screen.getByText('Mục tiêu Heo đất')).toBeVisible();
    expect(screen.queryByText('Ghi chú tự động')).toBeNull();
  });

  it('marks an item read on press and calls onNavigate', async () => {
    const onNavigate = jest.fn();
    await render(
      <LedgerProvider>
        <NotificationInboxScreen onNavigate={onNavigate} />
      </LedgerProvider>
    );

    expect(screen.getByTestId('notification-unread-dot-notif-ai-summary')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('notification-item-notif-ai-summary'));

    expect(screen.queryByTestId('notification-unread-dot-notif-ai-summary')).toBeNull();
    expect(onNavigate).toHaveBeenCalledWith('/reports');
  });

  it('marks all notifications read and shows empty state on Chưa đọc filter', async () => {
    await render(
      <LedgerProvider>
        <NotificationInboxScreen />
      </LedgerProvider>
    );

    await fireEvent.press(screen.getByTestId('notifications-mark-all-read'));
    expect(screen.getByTestId('notifications-mark-all-read')).toBeDisabled();

    await fireEvent.press(screen.getByTestId('notifications-filter-unread'));
    expect(screen.getByTestId('notifications-empty-state')).toBeVisible();
  });

  it('meets >= 48dp minimum touch targets for header controls and filter tabs', async () => {
    await render(
      <LedgerProvider>
        <NotificationInboxScreen />
      </LedgerProvider>
    );

    for (const testID of [
      'notifications-back-button',
      'notifications-mark-all-read',
      'notifications-filter-all',
      'notifications-filter-unread',
      'notifications-filter-transaction',
      'notifications-filter-ai',
    ]) {
      const style = StyleSheet.flatten(screen.getByTestId(testID).props.style);
      expect(style.minHeight).toBeGreaterThanOrEqual(48);
      expect(style.minWidth).toBeGreaterThanOrEqual(48);
    }
  });
});
