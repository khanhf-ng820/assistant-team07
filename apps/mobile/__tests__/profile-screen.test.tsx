import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { AuthProvider } from '../src/auth/AuthContext';
import { GreetingHeader } from '../src/components/dashboard/GreetingHeader';
import { ProfileScreen } from '../src/components/profile/ProfileScreen';
import { LedgerProvider, useLedger } from '../src/context/LedgerContext';
import { NotificationProvider } from '../src/context/NotificationContext';
import { ThemeProvider } from '../src/context/ThemeContext';
import { darkPalette, lightPalette } from '../src/theme';
import { NotificationSettingsModal } from '../src/components/notifications/NotificationSettingsModal';
import {
  deriveProfileInitials,
  formatGoalProgressLabel,
  validateStudentProfile,
} from '../src/profile/studentProfile';
import type { CarentaApiClient, CarentaRuntime } from '../src/runtime/carentaRuntime';

describe('ProfileScreen & ProfileEditModal (Issue #159)', () => {
  it('updates the profile surface and text when the theme changes', async () => {
    await render(
      <ThemeProvider initialMode="dark" storage={{ getMode: async () => null, setMode: async () => {} }}>
        <ProfileScreen />
      </ThemeProvider>
    );
    expect(StyleSheet.flatten(screen.getByTestId('profile-screen').props.style).backgroundColor).toBe(darkPalette.background);
    await fireEvent.press(screen.getByTestId('profile-theme-toggle'));
    expect(StyleSheet.flatten(screen.getByTestId('profile-screen').props.style).backgroundColor).toBe(lightPalette.background);
    expect(StyleSheet.flatten(screen.getByTestId('profile-fullname-display').props.style).color).toBe(lightPalette.text);
  });
  it('renders initials MA, personal info, goal progress, and monthly summary budget', async () => {
    expect(deriveProfileInitials('Nguyễn Minh Anh')).toBe('MA');
    expect(deriveProfileInitials('')).toBe('SV');
    expect(deriveProfileInitials('   Minh  ')).toBe('MI');
    expect(formatGoalProgressLabel(12_000_000, 12_000_000)).toBe('100% · Đã hoàn thành');
    expect(formatGoalProgressLabel(500_000, 0)).toBe('0% · còn 0 ₫');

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
    expect(screen.getByText('6.000.000 ₫')).toBeVisible();
    expect(screen.getByTestId('profile-budget-progress-text')).toHaveTextContent(/6\.000\.000 ₫/);
  });

  it('syncs goal and monthly allowance when LedgerContext onboardingProfile is populated', async () => {
    function ApplyOnboardingHarness() {
      const { applyOnboardingProfile } = useLedger();
      return (
        <Pressable
          testID="apply-onboarding-harness"
          onPress={() => {
            void applyOnboardingProfile({
              monthlyAllowanceVnd: 8_000_000,
              commitments: [],
              goal: {
                title: 'Quỹ thực tập',
                targetVnd: 4_000_000,
                initialSavedVnd: 1_000_000,
                deadline: '2026-12-30',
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
        <ApplyOnboardingHarness />
        <ProfileScreen />
      </LedgerProvider>
    );

    await fireEvent.press(screen.getByTestId('apply-onboarding-harness'));
    expect(screen.getByText('Quỹ thực tập')).toBeVisible();
    expect(screen.getByTestId('profile-goal-progress-text')).toHaveTextContent(
      '25% · còn 3.000.000 ₫'
    );
    expect(screen.getByText('8.000.000 ₫')).toBeVisible();
    expect(screen.getByTestId('profile-budget-progress-text')).toHaveTextContent(/8\.000\.000 ₫/);
  });

  it('unit-tests validateStudentProfile branches including negative/non-numeric income', () => {
    expect(
      validateStudentProfile({
        fullName: 'A',
        schoolSubtitle: '',
        birthDate: '12/05/2003',
        occupation: 'SV',
        monthlyIncomeText: '5000000',
        primaryIncomeSource: 'Gia đình',
      }).ok
    ).toBe(false);

    expect(
      validateStudentProfile({
        fullName: 'Nguyễn Minh Anh',
        schoolSubtitle: '',
        birthDate: '12/05/2003',
        occupation: 'SV',
        monthlyIncomeText: '-500000',
        primaryIncomeSource: 'Gia đình',
      })
    ).toEqual({
      ok: false,
      error: 'Thu nhập hàng tháng chỉ được nhập chữ số dương (ví dụ: 5500000).',
    });

    expect(
      validateStudentProfile({
        fullName: 'Nguyễn Minh Anh',
        schoolSubtitle: '',
        birthDate: '12/05/2003',
        occupation: 'SV',
        monthlyIncomeText: 'abc500',
        primaryIncomeSource: 'Gia đình',
      }).ok
    ).toBe(false);

    expect(
      validateStudentProfile({
        fullName: 'Nguyễn Minh Anh',
        schoolSubtitle: '',
        birthDate: '12/05/2003',
        occupation: 'SV',
        monthlyIncomeText: '0',
        primaryIncomeSource: 'Gia đình',
      }).ok
    ).toBe(false);

    expect(
      validateStudentProfile({
        fullName: 'Nguyễn Minh Anh',
        schoolSubtitle: '',
        birthDate: '12/05/2003',
        occupation: '  ',
        monthlyIncomeText: '5.500.000',
        primaryIncomeSource: 'Gia đình',
      }).ok
    ).toBe(false);

    expect(
      validateStudentProfile({
        fullName: 'Nguyễn Minh Anh',
        schoolSubtitle: '',
        birthDate: '12/05/2003',
        occupation: 'SV',
        monthlyIncomeText: '5.500.000',
        primaryIncomeSource: ' ',
      }).ok
    ).toBe(false);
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

  it('navigates from settings rows, opens NotificationSettingsModal, and surfaces signOut failures', async () => {
    const onNavigate = jest.fn();
    const signOut = jest.fn(async () => {
      throw new Error('Không thể xóa phiên đăng nhập');
    });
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
          <NotificationProvider serverBudgetSummary={null}>
            <ProfileScreen onNavigate={onNavigate} />
            <NotificationSettingsModal />
          </NotificationProvider>
        </LedgerProvider>
      </AuthProvider>
    );

    await fireEvent.press(screen.getByTestId('profile-settings-bank-link'));
    expect(onNavigate).toHaveBeenCalledWith('/auto-capture');

    await fireEvent.press(screen.getByTestId('profile-settings-notifications'));
    expect(screen.getByText('Cài đặt nhắc nhở thông minh')).toBeVisible();

    await fireEvent.press(screen.getByTestId('profile-settings-onboarding'));
    expect(onNavigate).toHaveBeenCalledWith('/onboarding');

    await fireEvent.press(screen.getByTestId('profile-logout-button'));
    expect(signOut).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(screen.getByTestId('profile-signout-error')).toHaveTextContent(
        'Không thể xóa phiên đăng nhập'
      );
    });
  });

  it('triggers onProfilePress from GreetingHeader profile button', async () => {
    const onProfilePress = jest.fn();
    await render(
      <LedgerProvider>
        <GreetingHeader onProfilePress={onProfilePress} />
      </LedgerProvider>
    );

    const profileBtn = screen.getByTestId('profile-button');
    const style = StyleSheet.flatten(profileBtn.props.style);
    expect(style.minWidth).toBeGreaterThanOrEqual(48);
    expect(style.minHeight).toBeGreaterThanOrEqual(48);

    await fireEvent.press(profileBtn);
    expect(onProfilePress).toHaveBeenCalledTimes(1);
  });

  it('meets >= 48dp touch targets across ProfileScreen and ProfileEditModal actions', async () => {
    await render(
      <LedgerProvider>
        <ProfileScreen onBack={jest.fn()} />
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
