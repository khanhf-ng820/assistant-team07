import React, { useMemo } from 'react';
import { ActivityIndicator, Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { type ChatConsentDecision, type ChatConsentPrompt, type ChatScope } from '../../api/contracts';
import { useThemeMode } from '../../context/ThemeContext';
import { radius, spacing, type ThemePalette, typography } from '../../theme';
import { PressableScale } from '../PressableScale';

export const CHAT_SCOPE_LABELS: Record<ChatScope, string> = {
  spending: 'Tổng hợp chi tiêu',
  history: 'Lịch sử khoản chi',
  income: 'Thu nhập',
  budget: 'Ngân sách',
  savings: 'Mục tiêu tiết kiệm',
  routine: 'Thói quen, lịch chi, lương, khoản cố định và hạn mức',
};

const PARAMETER_LABELS: Record<string, string> = {
  start_date: 'Từ ngày',
  end_date: 'Đến ngày',
  previous_start_date: 'Kỳ trước từ',
  previous_end_date: 'Kỳ trước đến',
  category: 'Danh mục',
  limit: 'Số giao dịch tối đa',
};

interface ChatConsentModalProps {
  prompt: ChatConsentPrompt | null;
  busy: boolean;
  error: string | null;
  onDecision: (decision: ChatConsentDecision) => void;
  onReset: () => void;
}

export function ChatConsentModal({ prompt, busy, error, onDecision, onReset }: ChatConsentModalProps) {
  const { palette } = useThemeMode();
  const styles = useMemo(() => createStyles(palette), [palette]);
  if (!prompt) return null;

  return (
    <Modal visible transparent animationType="slide" onRequestClose={() => { if (!busy) onDecision('deny'); }}>
      <View style={styles.backdrop}>
        <View style={styles.sheet} accessibilityViewIsModal testID="chat-consent-modal">
          <Text accessibilityRole="header" style={styles.title}>Cho phép AI xem dữ liệu?</Text>
          <Text style={styles.description}>Gemini cần đọc các thông tin sau để trả lời. Dữ liệu sẽ được gửi đến Gemini sau khi bạn đồng ý.</Text>
          <ScrollView style={styles.dataList} contentContainerStyle={styles.dataContent}>
            {prompt.data.map((entry, index) => (
              <View key={`${entry.scope}-${index}`} style={styles.dataCard}>
                <Text style={styles.dataTitle}>{entry.tool_label}</Text>
                <Text style={styles.description}>{entry.label}</Text>
                {Object.entries(entry.parameters).map(([key, value]) => (
                  <Text key={key} style={styles.parameter}>{PARAMETER_LABELS[key] ?? key}: {value}</Text>
                ))}
              </View>
            ))}
          </ScrollView>
          {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
          {busy && <ActivityIndicator color={palette.primary} accessibilityLabel="Đang xử lý yêu cầu" />}
          <PressableScale testID="chat-consent-once" accessibilityRole="button" disabled={busy} onPress={() => onDecision('once')} style={styles.primaryButton}>
            <Text style={styles.primaryText}>Cho phép lần này</Text>
          </PressableScale>
          <PressableScale testID="chat-consent-conversation" accessibilityRole="button" disabled={busy} onPress={() => onDecision('conversation')} style={styles.secondaryButton}>
            <Text style={styles.secondaryText}>Cho phép trong cuộc trò chuyện</Text>
          </PressableScale>
          <Text style={styles.description}>Quyền cuộc trò chuyện áp dụng cho các nhóm dữ liệu trên đến khi bạn bấm Mới hoặc rời chat.</Text>
          <PressableScale testID="chat-consent-deny" accessibilityRole="button" disabled={busy} onPress={() => onDecision('deny')} style={styles.secondaryButton}>
            <Text style={styles.secondaryText}>Từ chối</Text>
          </PressableScale>
          {error && <PressableScale accessibilityRole="button" disabled={busy} onPress={onReset} style={styles.secondaryButton}><Text style={styles.secondaryText}>Kết thúc cuộc trò chuyện</Text></PressableScale>}
        </View>
      </View>
    </Modal>
  );
}

const createStyles = (palette: ThemePalette) => StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: palette.overlay,
  },
  sheet: {
    maxHeight: '94%',
    backgroundColor: palette.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  title: {
    ...typography.heading,
    color: palette.text,
  },
  description: {
    ...typography.caption,
    color: palette.textSecondary,
  },
  dataList: {
    flexGrow: 0,
    flexShrink: 1,
    minHeight: 80,
  },
  dataContent: {
    gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  dataCard: {
    backgroundColor: palette.background,
    borderRadius: radius.md,
    borderColor: palette.border,
    borderWidth: 1,
    padding: spacing.md,
    gap: spacing.xs,
  },
  dataTitle: {
    ...typography.bodyBold,
    color: palette.text,
  },
  parameter: {
    ...typography.caption,
    color: palette.text,
  },
  primaryButton: {
    minHeight: 48,
    backgroundColor: palette.primary,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryText: {
    ...typography.bodyBold,
    color: palette.onPrimary,
  },
  secondaryButton: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryText: {
    ...typography.bodyBold,
    color: palette.text,
    textAlign: 'center',
  },
  error: {
    ...typography.caption,
    color: palette.dangerText,
  },
});
