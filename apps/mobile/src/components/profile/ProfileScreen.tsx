import React, { useMemo, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StyledIcon } from '../AppIcon';
import { Header } from '../Header';
import { useOptionalAuth } from '../../auth/AuthContext';
import { useOptionalLedger } from '../../context/LedgerContext';
import { useOptionalNotifications } from '../../context/NotificationContext';
import {
  computeGoalProgressPercent,
  DEFAULT_STUDENT_PROFILE,
  deriveProfileInitials,
  formatGoalProgressLabel,
  type StudentProfileData,
} from '../../profile/studentProfile';
import { useThemeMode } from '../../context/ThemeContext';
import { useStudentProfile } from '../../profile/useStudentProfile';
import { useOptionalSession } from '../../session/SessionContext';
import { type ThemePalette, radius, spacing, typography } from '../../theme';
import { formatVND } from '../../types/transaction';
import { PressableScale } from '../PressableScale';
import { ThemeToggleButton } from '../ThemeToggleButton';
import { ProfileEditModal } from './ProfileEditModal';

export type ProfileSettingsRoute = '/auto-capture' | '/onboarding' | '/plans';

export interface ProfileScreenProps {
  onBack?: () => void;
  onNavigate?: (route: ProfileSettingsRoute) => void;
  onOpenNotifications?: () => void;
  initialProfile?: StudentProfileData;
}

const DEFAULT_GOAL_TITLE = 'Mua laptop mới';
const DEFAULT_GOAL_TARGET_VND = 12_000_000;
const DEFAULT_GOAL_SAVED_VND = 8_160_000;

export function ProfileScreen({
  onBack,
  onNavigate,
  onOpenNotifications,
  initialProfile,
}: ProfileScreenProps) {
  const styles = useProfileStyles();
  const { palette } = useThemeMode();
  const auth = useOptionalAuth();
  const ledger = useOptionalLedger();
  const notifications = useOptionalNotifications();

  const session = useOptionalSession();
  const [localProfile, setLocalProfile] = useState<StudentProfileData>(
    initialProfile ?? DEFAULT_STUDENT_PROFILE
  );
  const student = useStudentProfile();
  const profile = student?.profile ?? localProfile;
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);

  const initials = useMemo(() => deriveProfileInitials(profile.fullName), [profile.fullName]);

  const activeGoal = ledger?.activeGoal;
  const goalTitle = activeGoal?.title ?? ledger?.onboardingProfile?.goal.title ?? DEFAULT_GOAL_TITLE;
  const goalTargetVnd =
    activeGoal?.target_amount ?? ledger?.onboardingProfile?.goal.targetVnd ?? DEFAULT_GOAL_TARGET_VND;
  const goalSavedVnd =
    activeGoal?.allocated_amount ?? ledger?.onboardingProfile?.goal.initialSavedVnd ?? DEFAULT_GOAL_SAVED_VND;
  const monthlyBudgetVnd =
    ledger?.onboardingProfile?.monthlyAllowanceVnd ??
    ledger?.monthlySummary?.budgetLimit ??
    0;
  const monthlySpentVnd = ledger?.monthlySummary?.totalSpent ?? 0;

  const goalProgressPct = computeGoalProgressPercent(goalSavedVnd, goalTargetVnd);
  const goalProgressText = formatGoalProgressLabel(goalSavedVnd, goalTargetVnd);
  const budgetProgressPct = computeGoalProgressPercent(monthlySpentVnd, monthlyBudgetVnd);
  const budgetProgressText =
    monthlyBudgetVnd > 0
      ? `${budgetProgressPct}% · đã chi ${formatVND(monthlySpentVnd)} trên ${formatVND(monthlyBudgetVnd)}`
      : 'Chưa thiết lập ngân sách tháng';

  const handleSignOut = () => {
    const signOut = session?.signOut ?? auth?.signOut;
    if (!signOut) {
      return;
    }
    setSignOutError(null);
    void signOut().catch((err: unknown) => {
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Không thể đăng xuất lúc này. Vui lòng thử lại.';
      setSignOutError(message);
    });
  };

  const displayedSignOutError = signOutError ?? auth?.error ?? null;

  return (
    <SafeAreaView testID="profile-screen" edges={['top', 'bottom']} style={styles.safeArea}>
      {/* Top Bar */}
      <Header
        title="Thông tin cá nhân"
        onBack={onBack}
        backTestID="profile-back-button"
        rightAction={
          <PressableScale
            testID="profile-edit-button"
            accessibilityRole="button"
            accessibilityLabel="Sửa thông tin cá nhân"
            onPress={() => setIsEditModalOpen(true)}
            style={styles.editButton}
          >
            <Text style={styles.editButtonText}>Sửa</Text>
          </PressableScale>
        }
      />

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
          <View style={styles.progressBlock}>
            <View style={styles.budgetHeader}>
              <Text style={styles.rowLabel}>Tiến độ ngân sách</Text>
              <Text testID="profile-budget-progress-text" style={styles.progressValue}>
                {budgetProgressText}
              </Text>
            </View>
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${budgetProgressPct}%` }]} />
            </View>
          </View>
        </View>

        {/* Settings Card */}
        <Text style={styles.sectionTitle}>Cài đặt</Text>
        <View style={styles.card}>
          <SettingsRow
            testID="profile-settings-bank-link"
            label="Đơn Shopee tự động"
            onPress={() => onNavigate?.('/auto-capture')}
          />
          <View style={styles.divider} />
          <SettingsRow
            testID="profile-settings-notifications"
            label="Thông báo"
            onPress={() => {
              if (onOpenNotifications) {
                onOpenNotifications();
              } else {
                notifications?.openSettingsModal();
              }
            }}
          />
          <View style={styles.divider} />
          <SettingsRow
            testID="profile-settings-fixed"
            label="Ngày lương và khoản cố định"
            onPress={() => onNavigate?.('/plans')}
          />
          <View style={styles.divider} />
          <SettingsRow
            testID="profile-settings-onboarding"
            label="Thiết lập tài chính"
            onPress={() => onNavigate?.('/onboarding')}
          />
          {session ? (
            <>
              <View style={styles.divider} />
              <View style={styles.switchRow}>
                <View style={styles.switchText}>
                  <Text style={styles.settingsLabel}>Bong bóng trợ lý AI</Text>
                  <Text style={styles.switchHint}>Chạm để nhắn, giữ để nói, kéo để di chuyển</Text>
                </View>
                <Switch
                  testID="profile-assistant-bubble"
                  accessibilityLabel="Bong bóng trợ lý AI"
                  value={session.assistantBubble.visible}
                  onValueChange={(visible) => {
                    session.setAssistantBubble({ visible }).catch(() =>
                      Alert.alert('Chưa lưu được cài đặt', 'Vui lòng thử lại.')
                    );
                  }}
                  trackColor={{ false: palette.borderStrong, true: palette.primary }}
                  thumbColor={palette.surface}
                />
              </View>
            </>
          ) : null}
        </View>

        <ThemeToggleButton variant="row" testID="profile-theme-toggle" />

        {displayedSignOutError ? (
          <View
            testID="profile-signout-error"
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            style={styles.signOutErrorBanner}
          >
            <Text style={styles.signOutErrorText}>{displayedSignOutError}</Text>
          </View>
        ) : null}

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
          if (!student) {
            setLocalProfile(updated);
            setIsEditModalOpen(false);
            return;
          }
          void student.save(updated).then(
            () => setIsEditModalOpen(false),
            (error: unknown) =>
              Alert.alert('Chưa lưu được hồ sơ', error instanceof Error ? error.message : 'Vui lòng thử lại.')
          );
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
  const styles = useProfileStyles();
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
  const styles = useProfileStyles();
  return (
    <PressableScale
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.settingsRow, pressed && styles.pressed]}
    >
      <Text style={styles.settingsLabel}>{label}</Text>
      <StyledIcon name="chevronRight" style={styles.chevron} />
    </PressableScale>
  );
}

function useProfileStyles() {
  const { palette } = useThemeMode();
  return useMemo(() => createStyles(palette), [palette]);
}

const createStyles = (palette: ThemePalette) => StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: palette.background,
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
    color: palette.primary,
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
    backgroundColor: palette.primarySoft,
    borderWidth: 2,
    borderColor: palette.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xs,
  },
  avatarText: {
    ...typography.title,
    color: palette.primary,
    fontWeight: '800',
  },
  fullName: {
    ...typography.heading,
    color: palette.text,
    fontWeight: '700',
    // Some Android fonts measure hugging text too narrow and drop its last word; full width avoids that.
    alignSelf: 'stretch',
    textAlign: 'center',
  },
  schoolSubtitle: {
    ...typography.caption,
    alignSelf: 'stretch',
    textAlign: 'center',
    color: palette.textSecondary,
  },
  sectionTitle: {
    ...typography.captionBold,
    color: palette.textSecondary,
    marginTop: spacing.xs,
  },
  card: {
    backgroundColor: palette.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: palette.border,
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
    color: palette.textSecondary,
  },
  rowValue: {
    ...typography.bodyBold,
    color: palette.text,
    flexShrink: 1,
    textAlign: 'right',
  },
  rowValueAccent: {
    color: palette.primary,
  },
  divider: {
    height: 1,
    backgroundColor: palette.border,
  },
  progressBlock: {
    paddingVertical: spacing.md,
    gap: spacing.sm,
  },
  budgetHeader: { gap: 2 },
  progressHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  progressValue: {
    ...typography.captionBold,
    color: palette.primary,
  },
  progressTrack: {
    height: 8,
    borderRadius: radius.full,
    backgroundColor: palette.background,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: radius.full,
    backgroundColor: palette.primary,
  },
  settingsRow: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 56 },
  switchText: { flex: 1, gap: 2 },
  switchHint: { ...typography.caption, color: palette.textSecondary },
  settingsLabel: {
    ...typography.bodyBold,
    color: palette.text,
  },
  chevron: {
    fontSize: 20,
    color: palette.textSecondary,
  },
  logoutButton: {
    minWidth: 48,
    minHeight: 48,
    marginTop: spacing.sm,
    borderRadius: radius.lg,
    backgroundColor: palette.dangerSoft,
    borderWidth: 1,
    borderColor: palette.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoutText: {
    ...typography.bodyBold,
    color: palette.text,
  },
  signOutErrorBanner: {
    borderRadius: radius.md,
    backgroundColor: palette.dangerSoft,
    borderWidth: 1,
    borderColor: palette.danger,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  signOutErrorText: {
    ...typography.captionBold,
    color: palette.dangerText,
  },
  pressed: {
    opacity: 0.75,
  },
});

export default ProfileScreen;
