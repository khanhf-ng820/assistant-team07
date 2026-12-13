import React, { useState } from 'react';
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
import { darkColors, radius, spacing, typography } from '../../theme';
import { PressableScale } from '../PressableScale';

export interface ProfileEditModalProps {
  visible: boolean;
  profile: StudentProfileData;
  onSave: (updated: StudentProfileData) => void;
  onClose: () => void;
}

function ProfileEditForm({
  profile,
  onSave,
  onClose,
}: Omit<ProfileEditModalProps, 'visible'>) {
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
        <View style={styles.fieldGroup}>
          <Text style={styles.label}>Họ và tên</Text>
          <TextInput
            testID="profile-edit-fullname"
            accessibilityLabel="Họ và tên"
            value={fullName}
            onChangeText={(text) => {
              setErrorMessage(null);
              setFullName(text);
            }}
            placeholder="Nguyễn Minh Anh"
            placeholderTextColor={darkColors.textSecondary}
            style={styles.input}
          />
        </View>

        <View style={styles.fieldGroup}>
          <Text style={styles.label}>Ngày sinh (DD/MM/YYYY)</Text>
          <TextInput
            testID="profile-edit-birthdate"
            accessibilityLabel="Ngày sinh"
            value={birthDate}
            onChangeText={(text) => {
              setErrorMessage(null);
              setBirthDate(text);
            }}
            placeholder="12/05/2003"
            placeholderTextColor={darkColors.textSecondary}
            style={styles.input}
          />
        </View>

        <View style={styles.fieldGroup}>
          <Text style={styles.label}>Công việc</Text>
          <TextInput
            testID="profile-edit-occupation"
            accessibilityLabel="Công việc"
            value={occupation}
            onChangeText={(text) => {
              setErrorMessage(null);
              setOccupation(text);
            }}
            placeholder="Sinh viên · Part-time thu ngân"
            placeholderTextColor={darkColors.textSecondary}
            style={styles.input}
          />
        </View>

        <View style={styles.fieldGroup}>
          <Text style={styles.label}>Thu nhập hàng tháng (VND)</Text>
          <TextInput
            testID="profile-edit-income"
            accessibilityLabel="Thu nhập hàng tháng"
            value={monthlyIncomeText}
            onChangeText={(text) => {
              setErrorMessage(null);
              setMonthlyIncomeText(text);
            }}
            keyboardType="numeric"
            placeholder="5500000"
            placeholderTextColor={darkColors.textSecondary}
            style={styles.input}
          />
        </View>

        <View style={styles.fieldGroup}>
          <Text style={styles.label}>Nguồn thu chính</Text>
          <TextInput
            testID="profile-edit-source"
            accessibilityLabel="Nguồn thu chính"
            value={primaryIncomeSource}
            onChangeText={(text) => {
              setErrorMessage(null);
              setPrimaryIncomeSource(text);
            }}
            placeholder="Học bổng + làm thêm"
            placeholderTextColor={darkColors.textSecondary}
            style={styles.input}
          />
        </View>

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
            key={`${profile.fullName}-${profile.birthDate}-${profile.monthlyIncomeVnd}`}
            profile={profile}
            onSave={onSave}
            onClose={onClose}
          />
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: darkColors.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderTopWidth: 1,
    borderColor: darkColors.border,
    padding: spacing.lg,
    maxHeight: '88%',
    gap: spacing.md,
  },
  title: {
    ...typography.heading,
    color: darkColors.text,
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
    color: darkColors.textSecondary,
  },
  input: {
    minHeight: 48,
    backgroundColor: darkColors.background,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: darkColors.border,
    paddingHorizontal: spacing.md,
    color: darkColors.text,
    ...typography.body,
  },
  errorBanner: {
    backgroundColor: darkColors.dangerSoft,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: darkColors.danger,
    padding: spacing.md,
  },
  errorText: {
    ...typography.captionBold,
    color: darkColors.text,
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
    borderColor: darkColors.border,
    backgroundColor: darkColors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelButtonText: {
    ...typography.bodyBold,
    color: darkColors.text,
  },
  saveButton: {
    flex: 1,
    minWidth: 48,
    minHeight: 48,
    borderRadius: radius.md,
    backgroundColor: darkColors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveButtonText: {
    ...typography.bodyBold,
    color: darkColors.onAccent,
  },
});

export default ProfileEditModal;
