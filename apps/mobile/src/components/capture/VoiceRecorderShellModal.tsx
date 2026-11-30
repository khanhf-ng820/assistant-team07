import React from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useCapture } from '../../context/CaptureContext';
import { colors, radius, spacing, typography } from '../../theme';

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
              <Text style={styles.closeIcon}>✕</Text>
            </Pressable>
          </View>

          {renderRecorder ? (
            renderRecorder()
          ) : (
            <View style={styles.statusCard}>
              <Text style={styles.micIcon}>🎙️</Text>
              <Text style={styles.statusTitle}>Micro đã sẵn sàng</Text>
              <Text style={styles.statusBody}>
                Nói ngắn gọn một khoản chi, ví dụ: &quot;Cơm trưa ba mươi lăm nghìn&quot; (tối đa 30 giây, tích hợp pipeline #49).
              </Text>
            </View>
          )}

          <View style={styles.actionsRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Hủy ghi âm"
              onPress={cancelCapture}
              style={({ pressed }) => [styles.cancelButton, pressed && styles.pressed]}
              testID="voice-shell-cancel"
            >
              <Text style={styles.cancelButtonText}>Hủy</Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Chuyển sang nhập thủ công"
              onPress={fallbackToManualEntry}
              style={({ pressed }) => [styles.manualButton, pressed && styles.pressed]}
              testID="voice-fallback-manual-button"
            >
              <Text style={styles.manualButtonText}>Nhập thủ công</Text>
            </Pressable>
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
    minHeight: 48,
    borderRadius: radius.md + 2,
    backgroundColor: colors.dangerSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelButtonText: {
    ...typography.bodyBold,
    color: colors.text,
  },
  manualButton: {
    flex: 2,
    minHeight: 48,
    borderRadius: radius.md + 2,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  manualButtonText: {
    ...typography.bodyBold,
    color: colors.surface,
  },
  pressed: {
    opacity: 0.8,
  },
});
