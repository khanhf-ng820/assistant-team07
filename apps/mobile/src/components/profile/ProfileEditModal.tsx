import React, { useMemo, useState } from 'react';
import {
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  validateStudentProfile,
  type StudentProfileData,
} from '../../profile/studentProfile';
import { useThemeMode } from '../../context/ThemeContext';
import { type ThemePalette, radius, spacing, typography } from '../../theme';
import { PressableScale } from '../PressableScale';
import { VndAmountInput } from '../VndAmountInput';

export interface ProfileEditModalProps {
  visible: boolean;
  profile: StudentProfileData;
  onSave: (updated: StudentProfileData) => void;
  onClose: () => void;
}

interface ProfileFieldProps {
  testID: string;
  label: string;
  accessibilityLabel: string;
  value: string;
  placeholder: string;
  keyboardType?: 'default' | 'numeric';
  onChangeText: (text: string) => void;
}

function ProfileField({
  testID,
  label,
  accessibilityLabel,
  value,
  placeholder,
  keyboardType = 'default',
  onChangeText,
}: ProfileFieldProps) {
  const { palette } = useThemeMode();
  const styles = useMemo(() => createStyles(palette), [palette]);
  return (
    <View style={styles.fieldGroup}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        testID={testID}
        accessibilityLabel={accessibilityLabel}
        value={value}
        onChangeText={onChangeText}
        keyboardType={keyboardType}
        placeholder={placeholder}
        placeholderTextColor={palette.textSecondary}
        style={styles.input}
      />
    </View>
  );
}

function ProfileEditForm({
  profile,
  onSave,
  onClose,
}: Omit<ProfileEditModalProps, 'visible'>) {
  const { palette } = useThemeMode();
  const styles = useMemo(() => createStyles(palette), [palette]);
  const [fullName, setFullName] = useState(profile.fullName);
  const [birthDate, setBirthDate] = useState(profile.birthDate);
  const [occupation, setOccupation] = useState(profile.occupation);
  const [monthlyIncomeText, setMonthlyIncomeText] = useState(
    String(profile.monthlyIncomeVnd)
  );
  const [primaryIncomeSource, setPrimaryIncomeSource] = useState(
    profile.primaryIncomeSource
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleFieldChange = (setter: (val: string) => void) => (text: string) => {
    setErrorMessage(null);
    setter(text);
  };

  const handleSubmit = () => {
    const result = validateStudentProfile({
      fullName,
      schoolSubtitle: profile.schoolSubtitle,
      birthDate,
      occupation,
      monthlyIncomeText,
      primaryIncomeSource,
    });
    if (!result.ok) {
      setErrorMessage(result.error);
      return;
    }
    setErrorMessage(null);
    onSave(result.profile);
  };

  return (
    <View style={styles.sheet}>
      <Text accessibilityRole="header" style={styles.title}>
        Chỉnh sửa thông tin cá nhân
      </Text>

      <ScrollView
        contentContainerStyle={styles.formContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <ProfileField
          testID="profile-edit-fullname"
          label="Họ và tên"
          accessibilityLabel="Họ và tên"
          value={fullName}
          placeholder="Nguyễn Minh Anh"
          onChangeText={handleFieldChange(setFullName)}
        />
        <ProfileField
          testID="profile-edit-birthdate"
          label="Ngày sinh (DD/MM/YYYY)"
          accessibilityLabel="Ngày sinh"
          value={birthDate}
          placeholder="12/05/2003"
          onChangeText={handleFieldChange(setBirthDate)}
        />
        <ProfileField
          testID="profile-edit-occupation"
          label="Công việc"
          accessibilityLabel="Công việc"
          value={occupation}
          placeholder="Sinh viên · Part-time thu ngân"
          onChangeText={handleFieldChange(setOccupation)}
        />
        <View style={styles.fieldGroup}>
          <Text style={styles.label}>Thu nhập hàng tháng (VND)</Text>
          <VndAmountInput
            testID="profile-edit-income"
            accessibilityLabel="Thu nhập hàng tháng"
            value={monthlyIncomeText}
            placeholder="5.500.000"
            placeholderTextColor={palette.textSecondary}
            onChangeText={handleFieldChange(setMonthlyIncomeText)}
            style={styles.input}
          />
        </View>
        <ProfileField
          testID="profile-edit-source"
          label="Nguồn thu chính"
          accessibilityLabel="Nguồn thu chính"
          value={primaryIncomeSource}
          placeholder="Học bổng + làm thêm"
          onChangeText={handleFieldChange(setPrimaryIncomeSource)}
        />

        {errorMessage ? (
          <View
            testID="profile-edit-error"
            accessibilityRole="alert"
            accessibilityLiveRegion="assertive"
            style={styles.errorBanner}
          >
            <Text style={styles.errorText}>{errorMessage}</Text>
          </View>
        ) : null}
      </ScrollView>

      <View style={styles.actionsRow}>
        <PressableScale
          testID="profile-edit-cancel"
          accessibilityRole="button"
          accessibilityLabel="Hủy"
          onPress={onClose}
          style={styles.cancelButton}
        >
          <Text style={styles.cancelButtonText}>Hủy</Text>
        </PressableScale>
        <PressableScale
          testID="profile-edit-save"
          accessibilityRole="button"
          accessibilityLabel="Lưu thay đổi"
          onPress={handleSubmit}
          style={styles.saveButton}
        >
          <Text style={styles.saveButtonText}>Lưu thay đổi</Text>
        </PressableScale>
      </View>
    </View>
  );
}

export function ProfileEditModal({
  visible,
  profile,
  onSave,
  onClose,
}: ProfileEditModalProps) {
  const { palette } = useThemeMode();
  const styles = useMemo(() => createStyles(palette), [palette]);
  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      accessibilityViewIsModal
      onRequestClose={onClose}
      testID="profile-edit-modal"
    >
      <View style={styles.backdrop}>
        {visible ? (
          <ProfileEditForm
            profile={profile}
            onSave={onSave}
            onClose={onClose}
          />
        ) : null}
      </View>
    </Modal>
  );
}

const createStyles = (palette: ThemePalette) => StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: palette.overlay,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: palette.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderTopWidth: 1,
    borderColor: palette.border,
    padding: spacing.lg,
    maxHeight: '88%',
    gap: spacing.md,
  },
  title: {
    ...typography.heading,
    color: palette.text,
  },
  formContent: {
    gap: spacing.md,
    paddingBottom: spacing.sm,
  },
  fieldGroup: {
    gap: spacing.xs,
  },
  label: {
    ...typography.captionBold,
    color: palette.textSecondary,
  },
  input: {
    minHeight: 48,
    backgroundColor: palette.background,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: palette.border,
    paddingHorizontal: spacing.md,
    color: palette.text,
    ...typography.body,
  },
  errorBanner: {
    backgroundColor: palette.dangerSoft,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: palette.danger,
    padding: spacing.md,
  },
  errorText: {
    ...typography.captionBold,
    color: palette.text,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: spacing.md,
  },
  cancelButton: {
    flex: 1,
    minWidth: 48,
    minHeight: 48,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: palette.border,
    backgroundColor: palette.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelButtonText: {
    ...typography.bodyBold,
    color: palette.text,
  },
  saveButton: {
    flex: 1,
    minWidth: 48,
    minHeight: 48,
    borderRadius: radius.md,
    backgroundColor: palette.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveButtonText: {
    ...typography.bodyBold,
    color: palette.onPrimary,
  },
});

export default ProfileEditModal;
