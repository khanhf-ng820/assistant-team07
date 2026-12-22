import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';
import { Alert } from 'react-native';
import { DayTransactionsSheet } from '../src/components/calendar/DayTransactionsSheet';
import { LedgerProvider } from '../src/context/LedgerContext';

describe('DayTransactionsSheet', () => {
  it('shows income separately without adding it to the daily expenditure', async () => {
    await render(
      <LedgerProvider initialDate="2024-07-10" initialTransactions={[
        { id: 'received', kind: 'income', amount: 500000, categoryId: 'other', note: 'Được tặng', date: '2024-07-10', time: '10:00', createdAt: '2024-07-10T03:00:00Z' },
        { id: 'spent', kind: 'expense', amount: 50000, categoryId: 'food', note: 'Ăn trưa', date: '2024-07-10', time: '12:00', createdAt: '2024-07-10T05:00:00Z' },
      ]}>
        <DayTransactionsSheet visible />
      </LedgerProvider>
    );
    expect(screen.getByTestId('day-total-amount')).toHaveTextContent('50.000 ₫');
    expect(screen.getByTestId('day-total-income')).toHaveTextContent('+500.000 ₫');
    expect(screen.getByTestId('transaction-item-received')).toHaveTextContent(/\+500\.000 ₫/);
    expect(screen.getByTestId('transaction-item-spent')).toHaveTextContent(/−50\.000 ₫/);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('renders itemized daily transactions and total amount for selected date 2024-07-10', async () => {
    const onClose = jest.fn();

    await render(
      <LedgerProvider initialDate="2024-07-10">
        <DayTransactionsSheet visible onClose={onClose} />
      </LedgerProvider>
    );

    expect(screen.getByText('Thu chi ngày đã chọn')).toBeTruthy();
    expect(screen.getByTestId('day-total-amount')).toHaveTextContent('290.000 ₫');
    expect(screen.getByText('3 khoản chi')).toBeTruthy();

    // Verify all 3 itemized transactions matching Figma Page 18
    expect(screen.getByText('Cơm trưa')).toBeTruthy();
    expect(screen.getByText('−65.000 ₫')).toBeTruthy();

    expect(screen.getByText('GrabBike')).toBeTruthy();
    expect(screen.getByText('−45.000 ₫')).toBeTruthy();

    expect(screen.getByText('Áo thun')).toBeTruthy();
    expect(screen.getByText('−180.000 ₫')).toBeTruthy();

    // Close button triggers callback
    await fireEvent.press(screen.getByTestId('close-day-sheet'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('deletes a transaction after user confirms the alert prompt', async () => {
    jest.spyOn(Alert, 'alert').mockImplementation((_title, _msg, buttons) => {
      const confirmBtn = buttons?.find((b) => b.style === 'destructive');
      confirmBtn?.onPress?.();
    });

    await render(
      <LedgerProvider initialDate="2024-07-10">
        <DayTransactionsSheet visible onClose={jest.fn()} />
      </LedgerProvider>
    );

    expect(screen.getByTestId('day-total-amount')).toHaveTextContent('290.000 ₫');
    await fireEvent.press(screen.getByTestId('delete-transaction-tx-2024-07-10-1'));

    expect(screen.queryByText('Cơm trưa')).toBeNull();
    expect(screen.getByTestId('day-total-amount')).toHaveTextContent('225.000 ₫');
    expect(screen.getByText('2 khoản chi')).toBeTruthy();
  });
});
