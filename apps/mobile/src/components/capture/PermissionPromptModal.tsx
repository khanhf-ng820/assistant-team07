import React from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CapturePermissionKind } from '../../capture/permissions';
import { useCapture } from '../../context/CaptureContext';
import { radius, shadows, spacing, typography } from '../../theme';
import { type ComponentColors, useThemedStyles } from '../../context/ThemeContext';
import { type AppIconName, StyledIcon } from '../AppIcon';
import { Button } from '../Button';

const PERMISSION_COPY: Record<
  CapturePermissionKind,
  { icon: AppIconName; title: string; reason: string }
> = {
  camera: {
    icon: 'camera',
    title: 'Cần quyền truy cập Camera',
    reason: 'CARENTA cần quyền camera để chụp hóa đơn hoặc ảnh chuyển khoản.',
  },
  media_library: {
    icon: 'image',
    title: 'Cần quyền truy cập Thư viện ảnh',
    reason: 'CARENTA cần quyền thư viện ảnh để bạn chọn ảnh hóa đơn có sẵn.',
  },
  microphone: {
    icon: 'mic',
    title: 'Cần quyền truy cập Micro',
    reason: 'CARENTA cần quyền micro để ghi âm mô tả khoản chi tiêu của bạn.',
  },
};

export function PermissionPromptModal() {
  const styles = useThemedStyles(makeStyles);
  const {
    captureFlow,
    permissionResult,
    retryPermission,
    openSettingsForPermission,
    dismissPermissionPrompt,
    fallbackToManualEntry,
  } = useCapture();

  const isVisible = captureFlow === 'permission_prompt' && permissionResult !== null;
  const kind: CapturePermissionKind = permissionResult?.kind ?? 'camera';
  const outcome = permissionResult?.outcome ?? 'denied';
  const copy = PERMISSION_COPY[kind];

  const statusLabel =
    outcome === 'blocked'
      ? 'Đã tắt trong Cài đặt'
      : outcome === 'unavailable'
        ? 'Thiết bị không hỗ trợ'
        : 'Chưa được cấp quyền';

  const getGuidanceText = (): string => {
    if (outcome === 'blocked') {
      return 'Quyền này đã bị tắt vĩnh viễn. Vui lòng mở Cài đặt hệ thống để bật lại hoặc dùng Nhập thủ công.';
    }
    if (outcome === 'unavailable') {
      return 'Thiết bị hoặc môi trường hiện tại chưa hỗ trợ quyền phần cứng này. Bạn vẫn có thể ghi chi tiêu bằng Nhập thủ công.';
    }
    return 'Bạn đã từ chối cấp quyền. Hãy thử cấp quyền lại hoặc chuyển sang Nhập thủ công.';
  };

  return (
    <Modal
      testID="permission-prompt-modal"
      visible={isVisible}
      transparent
      animationType="fade"
      onRequestClose={dismissPermissionPrompt}
    >
      <SafeAreaView style={styles.overlay}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Đóng thông báo quyền"
          onPress={dismissPermissionPrompt}
          style={StyleSheet.absoluteFill}
        />

        <View accessibilityViewIsModal testID="permission-prompt-card" style={[styles.card, shadows.lg]}>
          <View style={styles.headerRow}>
            <View style={styles.iconCircle}>
              <StyledIcon name={copy.icon} style={styles.iconText} />
            </View>
            <View style={styles.statusPill}>
              <Text style={styles.statusPillText}>{statusLabel}</Text>
            </View>
          </View>

          <Text accessibilityRole="header" style={styles.title}>
            {copy.title}
          </Text>
          <Text style={styles.reason}>{copy.reason}</Text>
          <Text style={styles.guidance} testID="permission-guidance-text">
            {getGuidanceText()}
          </Text>

          <View style={styles.actions}>
            {outcome === 'denied' ? (
              <Button
                variant="primary"
                title="Thử cấp quyền lại"
                accessibilityLabel="Thử cấp quyền lại"
                onPress={() => void retryPermission()}
                testID="permission-retry-button"
              />
            ) : null}

            {outcome === 'blocked' ? (
              <Button
                variant="primary"
                title="Mở Cài đặt"
                accessibilityLabel="Mở Cài đặt"
                onPress={() => void openSettingsForPermission()}
                testID="permission-open-settings-button"
              />
            ) : null}

            <Button
              variant="outline"
              title="Nhập thủ công thay thế"
              accessibilityLabel="Nhập thủ công thay thế"
              onPress={fallbackToManualEntry}
              style={styles.secondaryButton}
              textStyle={styles.secondaryButtonText}
              testID="permission-fallback-manual-button"
            />

            <Button
              variant="ghost"
              title="Đóng"
              accessibilityLabel="Đóng"
              onPress={dismissPermissionPrompt}
              style={styles.ghostButton}
              textStyle={styles.ghostButtonText}
              testID="permission-close-button"
            />
          </View>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const makeStyles = (colors: ComponentColors) => StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: colors.overlayBackdropDark,
    justifyContent: 'center',
    padding: spacing.xl,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    padding: spacing.xl,
    gap: spacing.md,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  iconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.primaryTint,
    borderWidth: 1,
    borderColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconText: {
    color: colors.primary,
    fontSize: 22,
  },
  statusPill: {
    backgroundColor: colors.dangerSoft,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: spacing.xs,
    borderRadius: radius.full,
  },
  statusPillText: {
    ...typography.captionBold,
    color: colors.text,
  },
  title: {
    ...typography.heading,
    color: colors.text,
    fontWeight: '700',
  },
  reason: {
    ...typography.body,
    color: colors.text,
  },
  guidance: {
    ...typography.caption,
    color: colors.muted,
    backgroundColor: colors.surfaceSubtle,
    padding: spacing.md,
    borderRadius: radius.md,
  },
  actions: {
    gap: spacing.sm + 2,
    marginTop: spacing.xs,
  },
  secondaryButton: {
    backgroundColor: colors.primaryTint,
    borderColor: colors.primary,
  },
  secondaryButtonText: {
    color: colors.primary,
  },
  ghostButton: {
    backgroundColor: colors.surfaceSubtle,
  },
  ghostButtonText: {
    color: colors.muted,
  },
});
