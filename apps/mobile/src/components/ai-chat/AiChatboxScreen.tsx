import React, { useMemo, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  buildAiChatReply,
  buildWelcomeMessage,
  QUICK_CHAT_PROMPTS,
  type AiChatMessage,
  type ChatLedgerSnapshot,
} from '../../ai-chat/chatAssistant';
import { useOptionalLedger } from '../../context/LedgerContext';
import { todayInVietnam } from '../../savings/goal';
import { darkColors, radius, spacing, typography } from '../../theme';
import { PressableScale } from '../PressableScale';
import { AiChatMessageBubble } from './AiChatMessageBubble';

export interface AiChatboxScreenProps {
  userName?: string;
  onBack?: () => void;
}

export function AiChatboxScreen({
  userName = 'Minh Anh',
  onBack,
}: AiChatboxScreenProps) {
  const ledger = useOptionalLedger();
  const nextIdRef = useRef(1);
  const todayIso = todayInVietnam();

  const ledgerSnapshot = useMemo<ChatLedgerSnapshot | null>(() => {
    if (!ledger) {
      return null;
    }
    return {
      transactions: ledger.transactions,
      availableBalance: ledger.availableBalance,
      dailyBudgetLimit: ledger.dailyBudgetLimit,
      todaySpentVnd: ledger.getSummaryForDate(todayIso).totalSpent,
      onboardingProfile: ledger.onboardingProfile,
      todayIso,
    };
  }, [ledger, todayIso]);

  const [messages, setMessages] = useState<readonly AiChatMessage[]>(() => [
    buildWelcomeMessage(userName),
  ]);
  const [draftInput, setDraftInput] = useState('');

  const submitQuestion = (rawQuestion: string) => {
    const trimmed = rawQuestion.trim();
    if (!trimmed || !ledgerSnapshot) {
      return;
    }

    const seq = nextIdRef.current++;
    const userMessage: AiChatMessage = {
      id: `user-msg-${seq}`,
      sender: 'user',
      text: trimmed,
      timestampLabel: 'Vừa xong',
      statusLabel: 'Đã xem',
    };
    const reply = buildAiChatReply(trimmed, ledgerSnapshot, `ai-reply-${seq}`);

    setMessages((prev) => [...prev, userMessage, reply]);
    setDraftInput('');
  };

  const canSend = Boolean(ledgerSnapshot) && draftInput.trim().length > 0;

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
      {/* Top Bar */}
      <View style={styles.header}>
        <PressableScale
          testID="ai-chat-back-button"
          accessibilityRole="button"
          accessibilityLabel="Quay lại"
          onPress={onBack}
          hitSlop={8}
          style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}
        >
          <Text style={styles.backIcon}>←</Text>
        </PressableScale>

        <View style={styles.headerCenter}>
          <Text accessibilityRole="header" style={styles.headerTitle}>
            Trợ lý tài chính AI
          </Text>
          <View style={styles.statusRow}>
            <View style={styles.onlineDot} />
            <Text style={styles.onlineLabel}>Đang hoạt động</Text>
          </View>
        </View>

        <View style={styles.headerSpacer} />
      </View>

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.flexContainer}
      >
        {!ledgerSnapshot ? (
          <View style={styles.unavailableContainer} testID="ai-chat-ledger-unavailable">
            <Text style={styles.unavailableTitle}>Chưa có dữ liệu sổ chi tiêu</Text>
            <Text style={styles.unavailableSubtitle}>
              Vui lòng mở Trợ lý AI từ màn hình chính sau khi phiên làm việc sẵn sàng để phân tích chi tiêu của bạn.
            </Text>
          </View>
        ) : (
          <>
            <ScrollView
              contentContainerStyle={styles.messagesContent}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              <View style={styles.datePill}>
                <Text style={styles.datePillText}>Hôm nay</Text>
              </View>

              {messages.map((msg) => (
                <AiChatMessageBubble key={msg.id} message={msg} />
              ))}
            </ScrollView>

            {/* Quick Prompts Strip */}
            <View style={styles.quickPromptsBar}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.quickPromptsContent}
              >
                {QUICK_CHAT_PROMPTS.map((prompt, index) => (
                  <PressableScale
                    key={prompt}
                    testID={`ai-chat-prompt-${index}`}
                    accessibilityRole="button"
                    accessibilityLabel={prompt}
                    onPress={() => submitQuestion(prompt)}
                    style={styles.promptChip}
                  >
                    <Text style={styles.promptChipText}>{prompt}</Text>
                  </PressableScale>
                ))}
              </ScrollView>
            </View>

            {/* Bottom Composer */}
            <View style={styles.composerBar}>
              <TextInput
                testID="ai-chat-input"
                accessibilityLabel="Nhập câu hỏi cho AI"
                value={draftInput}
                onChangeText={setDraftInput}
                placeholder="Nhập câu hỏi cho AI..."
                placeholderTextColor={darkColors.textSecondary}
                returnKeyType="send"
                onSubmitEditing={() => submitQuestion(draftInput)}
                style={styles.input}
              />
              <PressableScale
                testID="ai-chat-send-button"
                accessibilityRole="button"
                accessibilityLabel="Gửi câu hỏi"
                accessibilityState={{ disabled: !canSend }}
                disabled={!canSend}
                onPress={() => submitQuestion(draftInput)}
                style={({ pressed }) => [
                  styles.sendButton,
                  !canSend && styles.sendButtonDisabled,
                  pressed && styles.pressed,
                ]}
              >
                <Text
                  style={[
                    styles.sendButtonText,
                    !canSend && styles.sendButtonTextDisabled,
                  ]}
                >
                  Gửi
                </Text>
              </PressableScale>
            </View>
          </>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: darkColors.background,
  },
  flexContainer: {
    flex: 1,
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
  headerCenter: {
    alignItems: 'center',
    gap: 2,
  },
  headerTitle: {
    ...typography.heading,
    color: darkColors.text,
    fontWeight: '700',
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  onlineDot: {
    width: 8,
    height: 8,
    borderRadius: radius.full,
    backgroundColor: darkColors.accent,
  },
  onlineLabel: {
    ...typography.caption,
    color: darkColors.textSecondary,
  },
  headerSpacer: {
    width: 48,
  },
  messagesContent: {
    padding: spacing.lg,
    gap: spacing.md,
  },
  datePill: {
    alignSelf: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radius.full,
    backgroundColor: darkColors.surface,
    borderWidth: 1,
    borderColor: darkColors.border,
  },
  datePillText: {
    ...typography.captionBold,
    color: darkColors.textSecondary,
  },
  quickPromptsBar: {
    paddingVertical: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: darkColors.border,
  },
  quickPromptsContent: {
    paddingHorizontal: spacing.lg,
    gap: spacing.sm,
  },
  promptChip: {
    minWidth: 48,
    minHeight: 48,
    paddingHorizontal: spacing.md,
    borderRadius: radius.full,
    backgroundColor: darkColors.surface,
    borderWidth: 1,
    borderColor: darkColors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  promptChipText: {
    ...typography.captionBold,
    color: darkColors.accent,
  },
  composerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: darkColors.border,
    backgroundColor: darkColors.surface,
  },
  input: {
    flex: 1,
    minHeight: 48,
    borderRadius: radius.full,
    backgroundColor: darkColors.background,
    borderWidth: 1,
    borderColor: darkColors.border,
    paddingHorizontal: spacing.lg,
    color: darkColors.text,
    ...typography.body,
  },
  sendButton: {
    minWidth: 48,
    minHeight: 48,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.full,
    backgroundColor: darkColors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendButtonDisabled: {
    backgroundColor: darkColors.surfaceElevated,
  },
  sendButtonText: {
    ...typography.bodyBold,
    color: darkColors.onAccent,
  },
  sendButtonTextDisabled: {
    color: darkColors.textSecondary,
  },
  unavailableContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
    gap: spacing.sm,
  },
  unavailableTitle: {
    ...typography.heading,
    color: darkColors.text,
    textAlign: 'center',
  },
  unavailableSubtitle: {
    ...typography.body,
    color: darkColors.textSecondary,
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.75,
  },
});

export default AiChatboxScreen;
