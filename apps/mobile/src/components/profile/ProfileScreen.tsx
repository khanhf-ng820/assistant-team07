import React, { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useOptionalAuth } from '../../auth/AuthContext';
import { useOptionalLedger } from '../../context/LedgerContext';
import {
  computeGoalProgressPercent,
  DEFAULT_STUDENT_PROFILE,
  deriveProfileInitials,
  formatGoalProgressLabel,
  type StudentProfileData,
} from '../../profile/studentProfile';
import { darkColors, radius, spacing, typography } from '../../theme';
import { formatVND } from '../../types/transaction';
import { PressableScale } from '../PressableScale';
import { ProfileEditModal } from './ProfileEditModal';

export type ProfileSettingsRoute = '/auto-capture' | '/notifications' | '/onboarding';

export interface ProfileScreenProps {
  onBack?: () => void;
  onNavigate?: (route: ProfileSettingsRoute) => void;
  initialProfile?: StudentProfileData;
}

const DEFAULT_GOAL_TITLE = 'Mua laptop mới';
const DEFAULT_GOAL_TARGET_VND = 12_000_000;
const DEFAULT_GOAL_SAVED_VND = 8_160_000;

export function ProfileScreen({
  onBack,
  onNavigate,
  initialProfile,
}: ProfileScreenProps) {
  const auth = useOptionalAuth();
  const ledger = useOptionalLedger();

  const [profile, setProfile] = useState<StudentProfileData>(
    initialProfile ?? DEFAULT_STUDENT_PROFILE
  );
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);

  const initials = useMemo(() => deriveProfileInitials(profile.fullName), [profile.fullName]);

  const goalTitle = ledger?.onboardingProfile?.goal.title ?? DEFAULT_GOAL_TITLE;
  const goalTargetVnd = ledger?.onboardingProfile?.goal.targetVnd ?? DEFAULT_GOAL_TARGET_VND;
  const goalSavedVnd =
    ledger?.onboardingProfile?.goal.initialSavedVnd ?? DEFAULT_GOAL_SAVED_VND;
  const monthlyBudgetVnd =
    ledger?.onboardingProfile?.monthlyAllowanceVnd ?? ledger?.availableBalance ?? 4_500_000;

  const goalProgressPct = computeGoalProgressPercent(goalSavedVnd, goalTargetVnd);
  const goalProgressText = formatGoalProgressLabel(goalSavedVnd, goalTargetVnd);

  const handleSignOut = () => {
    if (auth) {
      void auth.signOut().catch(() => {
        // AuthContext surfaces sign-out storage errors.
      });
    }
  };

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
      {/* Top Bar */}
      <View style={styles.header}>
        <PressableScale
          testID="profile-back-button"
          accessibilityRole="button"
          accessibilityLabel="Quay lại"
          onPress={onBack}
          hitSlop={8}
          style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}
        >
          <Text style={styles.backIcon}>←</Text>
        </PressableScale>

        <Text accessibilityRole="header" style={styles.headerTitle}>
          Thông tin cá nhân
        </Text>

        <PressableScale
          testID="profile-edit-button"
          accessibilityRole="button"
          accessibilityLabel="Sửa thông tin cá nhân"
          onPress={() => setIsEditModalOpen(true)}
          hitSlop={8}
          style={({ pressed }) => [styles.editButton, pressed && styles.pressed]}
        >
          <Text style={styles.editButtonText}>Sửa</Text>
        </PressableScale>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Avatar Hero */}
        <View style={styles.heroBlock}>
          <View testID="profile-avatar-initials" style={styles.avatarCircle}>
            <Text style={styles.avatarText}>{initials}</Text>
          </View>
          <Text testID="profile-fullname-display" style={styles.fullName}>
            {profile.fullName}
          </Text>
          <Text style={styles.schoolSubtitle}>{profile.schoolSubtitle}</Text>
        </View>

        {/* Personal Info Card */}
        <View style={styles.card}>
          <InfoRow label="Họ và tên" value={profile.fullName} />
          <View style={styles.divider} />
          <InfoRow label="Ngày sinh" value={profile.birthDate} />
          <View style={styles.divider} />
          <InfoRow label="Công việc" value={profile.occupation} />
          <View style={styles.divider} />
          <InfoRow
            label="Thu nhập hàng tháng"
            value={formatVND(profile.monthlyIncomeVnd)}
            accent
          />
          <View style={styles.divider} />
          <InfoRow label="Nguồn thu chính" value={profile.primaryIncomeSource} />
        </View>

        {/* Financial Goal Card */}
        <Text style={styles.sectionTitle}>Mục tiêu tài chính</Text>
        <View style={styles.card}>
          <InfoRow label="Mục tiêu tiết kiệm" value={goalTitle} />
          <View style={styles.divider} />
          <InfoRow label="Số tiền mục tiêu" value={formatVND(goalTargetVnd)} />
          <View style={styles.divider} />
          <View style={styles.progressBlock}>
            <View style={styles.progressHeader}>
              <Text style={styles.rowLabel}>Tiến độ</Text>
              <Text testID="profile-goal-progress-text" style={styles.progressValue}>
                {goalProgressText}
              </Text>
            </View>
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${goalProgressPct}%` }]} />
            </View>
          </View>
          <View style={styles.divider} />
          <InfoRow
            label="Ngân sách hàng tháng"
            value={formatVND(monthlyBudgetVnd)}
            accent
          />
        </View>

        {/* Settings Card */}
        <Text style={styles.sectionTitle}>Cài đặt</Text>
        <View style={styles.card}>
          <SettingsRow
            testID="profile-settings-bank-link"
            label="Liên kết ngân hàng"
            onPress={() => onNavigate?.('/auto-capture')}
          />
          <View style={styles.divider} />
          <SettingsRow
            testID="profile-settings-notifications"
            label="Thông báo"
            onPress={() => onNavigate?.('/notifications')}
          />
          <View style={styles.divider} />
          <SettingsRow
            testID="profile-settings-onboarding"
            label="Thiết lập tài chính"
            onPress={() => onNavigate?.('/onboarding')}
          />
        </View>

        {/* Logout */}
        <PressableScale
          testID="profile-logout-button"
          accessibilityRole="button"
          accessibilityLabel="Đăng xuất"
          onPress={handleSignOut}
          style={({ pressed }) => [styles.logoutButton, pressed && styles.pressed]}
        >
          <Text style={styles.logoutText}>Đăng xuất</Text>
        </PressableScale>
      </ScrollView>

      <ProfileEditModal
        visible={isEditModalOpen}
        profile={profile}
        onSave={(updated) => {
          setProfile(updated);
          setIsEditModalOpen(false);
        }}
        onClose={() => setIsEditModalOpen(false)}
      />
    </SafeAreaView>
  );
}

function InfoRow({
  label,
  value,
  accent = false,
}: {
  label: string;
  value: string;
  accent?: boolean;
}) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={[styles.rowValue, accent && styles.rowValueAccent]} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

function SettingsRow({
  testID,
  label,
  onPress,
}: {
  testID: string;
  label: string;
  onPress: () => void;
}) {
  return (
    <PressableScale
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.settingsRow, pressed && styles.pressed]}
    >
      <Text style={styles.settingsLabel}>{label}</Text>
      <Text style={styles.chevron}>›</Text>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: darkColors.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: darkColors.border,
  },
  backButton: {
    minWidth: 48,
    minHeight: 48,
    borderRadius: radius.full,
    backgroundColor: darkColors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backIcon: {
    color: darkColors.text,
    fontSize: 20,
    fontWeight: '700',
  },
  headerTitle: {
    ...typography.heading,
    color: darkColors.text,
    fontWeight: '700',
  },
  editButton: {
    minWidth: 48,
    minHeight: 48,
    alignItems: 'flex-end',
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
  },
  editButtonText: {
    ...typography.bodyBold,
    color: darkColors.accent,
  },
  scrollContent: {
    padding: spacing.lg,
    gap: spacing.md,
    paddingBottom: spacing.xxl,
  },
  heroBlock: {
    alignItems: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.md,
  },
  avatarCircle: {
    width: 76,
    height: 76,
    borderRadius: radius.full,
    backgroundColor: darkColors.accentSoft,
    borderWidth: 2,
    borderColor: darkColors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xs,
  },
  avatarText: {
    ...typography.title,
    color: darkColors.accent,
    fontWeight: '800',
  },
  fullName: {
    ...typography.heading,
    color: darkColors.text,
    fontWeight: '700',
  },
  schoolSubtitle: {
    ...typography.caption,
    color: darkColors.textSecondary,
  },
  sectionTitle: {
    ...typography.captionBold,
    color: darkColors.textSecondary,
    marginTop: spacing.xs,
  },
  card: {
    backgroundColor: darkColors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: darkColors.border,
    paddingHorizontal: spacing.lg,
  },
  row: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingVertical: spacing.sm,
  },
  rowLabel: {
    ...typography.body,
    color: darkColors.textSecondary,
  },
  rowValue: {
    ...typography.bodyBold,
    color: darkColors.text,
    flexShrink: 1,
    textAlign: 'right',
  },
  rowValueAccent: {
    color: darkColors.accent,
  },
  divider: {
    height: 1,
    backgroundColor: darkColors.border,
  },
  progressBlock: {
    paddingVertical: spacing.md,
    gap: spacing.sm,
  },
  progressHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  progressValue: {
    ...typography.captionBold,
    color: darkColors.accent,
  },
  progressTrack: {
    height: 8,
    borderRadius: radius.full,
    backgroundColor: darkColors.background,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: radius.full,
    backgroundColor: darkColors.accent,
  },
  settingsRow: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  settingsLabel: {
    ...typography.bodyBold,
    color: darkColors.text,
  },
  chevron: {
    fontSize: 20,
    color: darkColors.textSecondary,
  },
  logoutButton: {
    minWidth: 48,
    minHeight: 48,
    marginTop: spacing.sm,
    borderRadius: radius.lg,
    backgroundColor: darkColors.dangerSoft,
    borderWidth: 1,
    borderColor: darkColors.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoutText: {
    ...typography.bodyBold,
    color: darkColors.text,
  },
  pressed: {
    opacity: 0.75,
  },
});

export default ProfileScreen;
