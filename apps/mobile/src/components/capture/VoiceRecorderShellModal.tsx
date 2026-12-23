import React from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StyledIcon } from '../AppIcon';
import { useCapture } from '../../context/CaptureContext';
import { colors, radius, spacing, typography } from '../../theme';
import { Button } from '../Button';

interface VoiceRecorderShellModalProps {
  renderRecorder?: () => React.ReactNode;
}

/**
 * Launch shell for the Voice AI recorder bar (#49).
 * Microphone permission is already verified before this modal opens.
 */
export function VoiceRecorderShellModal({ renderRecorder }: VoiceRecorderShellModalProps = {}) {
  const { captureFlow, cancelCapture, fallbackToManualEntry } = useCapture();

  const isVisible = captureFlow === 'recording';

  return (
    <Modal
      testID="voice-recorder-shell-modal"
      visible={isVisible}
      transparent
      animationType="slide"
      onRequestClose={cancelCapture}
    >
      <View accessibilityViewIsModal testID="voice-recorder-overlay" style={styles.overlay}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Đóng ghi âm"
          onPress={cancelCapture}
          style={StyleSheet.absoluteFill}
        />

        <SafeAreaView edges={['bottom']} style={styles.sheet}>
          <View style={styles.headerRow}>
            <Text accessibilityRole="header" style={styles.title}>
              Ghi âm khoản chi
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Đóng ghi âm"
              onPress={cancelCapture}
              hitSlop={8}
              style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}
              testID="voice-shell-close"
            >
              <StyledIcon name="close" style={styles.closeIcon} />
            </Pressable>
          </View>

          {renderRecorder ? (
            renderRecorder()
          ) : (
            <View style={styles.statusCard}>
              <StyledIcon name="mic" style={styles.micIcon} />
              <Text style={styles.statusTitle}>Micro đã sẵn sàng</Text>
              <Text style={styles.statusBody}>
                Nói ngắn gọn một khoản chi, ví dụ: &quot;Cơm trưa ba mươi lăm nghìn&quot; (tối đa 30 giây, tích hợp pipeline #49).
              </Text>
            </View>
          )}

          <View style={styles.actionsRow}>
            <Button
              variant="danger"
              title="Hủy"
              accessibilityLabel="Hủy ghi âm"
              onPress={cancelCapture}
              style={styles.cancelButton}
              textStyle={styles.cancelButtonText}
              testID="voice-shell-cancel"
            />

            <Button
              variant="primary"
              title="Nhập thủ công"
              accessibilityLabel="Chuyển sang nhập thủ công"
              onPress={fallbackToManualEntry}
              style={styles.manualButton}
              testID="voice-fallback-manual-button"
            />
          </View>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: colors.overlayBackdrop,
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    padding: spacing.lg,
    gap: spacing.lg,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  title: {
    ...typography.heading,
    color: colors.text,
    fontWeight: '700',
  },
  closeButton: {
    minWidth: 48,
    minHeight: 48,
    borderRadius: radius.md + 2,
    backgroundColor: colors.surfaceSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeIcon: {
    ...typography.subheading,
    fontWeight: '700',
    color: colors.muted,
  },
  statusCard: {
    backgroundColor: colors.primaryTint,
    borderWidth: 1,
    borderColor: colors.primaryLight,
    borderRadius: radius.xl,
    padding: spacing.lg,
    alignItems: 'center',
    gap: spacing.sm,
  },
  micIcon: {
    color: colors.primary,
    fontSize: 32,
  },
  statusTitle: {
    ...typography.subheading,
    color: colors.primary,
  },
  statusBody: {
    ...typography.caption,
    color: colors.muted,
    textAlign: 'center',
  },
  actionsRow: {
    flexDirection: 'row',
    gap: spacing.md,
  },
  cancelButton: {
    flex: 1,
    backgroundColor: colors.dangerSoft,
  },
  cancelButtonText: {
    color: colors.text,
  },
  manualButton: {
    flex: 2,
  },
  pressed: {
    opacity: 0.8,
  },
});
