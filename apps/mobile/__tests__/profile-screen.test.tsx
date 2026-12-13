import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';
import { StyleSheet } from 'react-native';
import { AuthProvider } from '../src/auth/AuthContext';
import { ProfileScreen } from '../src/components/profile/ProfileScreen';
import { LedgerProvider } from '../src/context/LedgerContext';
import { deriveProfileInitials } from '../src/profile/studentProfile';
import type { CarentaApiClient, CarentaRuntime } from '../src/runtime/carentaRuntime';

describe('ProfileScreen & ProfileEditModal (Issue #159)', () => {
  it('renders initials MA, personal info, goal progress, and monthly budget', async () => {
    expect(deriveProfileInitials('Nguyễn Minh Anh')).toBe('MA');

    await render(
      <LedgerProvider>
        <ProfileScreen />
      </LedgerProvider>
    );

    expect(screen.getByRole('header', { name: 'Thông tin cá nhân' })).toBeVisible();
    expect(screen.getByTestId('profile-avatar-initials')).toHaveTextContent('MA');
    expect(screen.getByTestId('profile-fullname-display')).toHaveTextContent('Nguyễn Minh Anh');
    expect(screen.getByText('Sinh viên năm 3 · Đại học Kinh tế')).toBeVisible();
    expect(screen.getByText('Mua laptop mới')).toBeVisible();
    expect(screen.getByTestId('profile-goal-progress-text')).toHaveTextContent(
      '68% · còn 3.840.000 ₫'
    );
    expect(screen.getByText('4.500.000 ₫')).toBeVisible();
  });

  it('validates empty name / bad birth date in ProfileEditModal and saves valid updates', async () => {
    await render(
      <LedgerProvider>
        <ProfileScreen />
      </LedgerProvider>
    );

    await fireEvent.press(screen.getByTestId('profile-edit-button'));
    const modal = screen.getByTestId('profile-edit-modal');
    expect(modal.props.accessibilityViewIsModal).toBe(true);

    // Invalid empty name
    await fireEvent.changeText(screen.getByTestId('profile-edit-fullname'), ' ');
    await fireEvent.press(screen.getByTestId('profile-edit-save'));
    expect(screen.getByTestId('profile-edit-error')).toBeVisible();

    // Invalid birth date
    await fireEvent.changeText(screen.getByTestId('profile-edit-fullname'), 'Trần Hoàng Nam');
    await fireEvent.changeText(screen.getByTestId('profile-edit-birthdate'), '31/02/2003');
    await fireEvent.press(screen.getByTestId('profile-edit-save'));
    expect(screen.getByTestId('profile-edit-error')).toBeVisible();

    // Valid edit saves and updates initials & display name
    await fireEvent.changeText(screen.getByTestId('profile-edit-birthdate'), '15/08/2003');
    await fireEvent.changeText(screen.getByTestId('profile-edit-income'), '6200000');
    await fireEvent.press(screen.getByTestId('profile-edit-save'));

    expect(screen.getByTestId('profile-fullname-display')).toHaveTextContent('Trần Hoàng Nam');
    expect(screen.getByTestId('profile-avatar-initials')).toHaveTextContent('HN');
  });

  it('navigates from settings rows and calls AuthProvider.signOut on Đăng xuất', async () => {
    const onNavigate = jest.fn();
    const signOut = jest.fn(async () => {});
    const stableSnapshot = {
      status: 'authenticated' as const,
      student: { id: 'stu-1', email: 'anh@student.edu.vn', role: 'authenticated' },
      error: null,
      isApiConfigured: false,
      canRetryRestore: false,
    };
    const mockRuntime: CarentaRuntime = {
      getSnapshot: () => stableSnapshot,
      subscribe: () => () => {},
      restore: async () => {},
      signIn: async () => {},
      signOut,
      apiClient: {} as CarentaApiClient,
    };

    await render(
      <AuthProvider runtime={mockRuntime}>
        <LedgerProvider>
          <ProfileScreen onNavigate={onNavigate} />
        </LedgerProvider>
      </AuthProvider>
    );

    await fireEvent.press(screen.getByTestId('profile-settings-bank-link'));
    expect(onNavigate).toHaveBeenCalledWith('/auto-capture');

    await fireEvent.press(screen.getByTestId('profile-settings-notifications'));
    expect(onNavigate).toHaveBeenCalledWith('/notifications');

    await fireEvent.press(screen.getByTestId('profile-settings-onboarding'));
    expect(onNavigate).toHaveBeenCalledWith('/onboarding');

    await fireEvent.press(screen.getByTestId('profile-logout-button'));
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it('meets >= 48dp touch targets across ProfileScreen and ProfileEditModal actions', async () => {
    await render(
      <LedgerProvider>
        <ProfileScreen />
      </LedgerProvider>
    );

    for (const testID of [
      'profile-back-button',
      'profile-edit-button',
      'profile-settings-bank-link',
      'profile-settings-notifications',
      'profile-settings-onboarding',
      'profile-logout-button',
    ]) {
      const style = StyleSheet.flatten(screen.getByTestId(testID).props.style);
      expect(style.minHeight).toBeGreaterThanOrEqual(48);
    }

    await fireEvent.press(screen.getByTestId('profile-edit-button'));
    for (const testID of ['profile-edit-cancel', 'profile-edit-save']) {
      const style = StyleSheet.flatten(screen.getByTestId(testID).props.style);
      expect(style.minHeight).toBeGreaterThanOrEqual(48);
      expect(style.minWidth).toBeGreaterThanOrEqual(48);
    }
  });
});
