import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BackButton } from '../BackButton';
import {
  ACTION_CHAT_PROMPTS,
  type AiChatMessage,
  buildAiChatReply,
  buildWelcomeMessage,
  formatShortVnd,
  QUICK_CHAT_PROMPTS,
} from '../../ai-chat/chatAssistant';
import { type ChatConsentDecision, type ChatConsentPrompt, type ChatScope, type ChatTurnResponse } from '../../api/contracts';
import { formatApiError } from '../../api/errors';
import { useOptionalAuth } from '../../auth/AuthContext';
import { useOptionalLedger } from '../../context/LedgerContext';
import { useThemeMode } from '../../context/ThemeContext';
import { fromChatAction, introduceAction } from '../../planner/appActions';
import { type AppAction, interpretCommand } from '../../planner/commands';
import { useAppActions } from '../../planner/useAppActions';
import { type CarentaApiClient } from '../../runtime/carentaRuntime';
import { givenName, useOptionalSession } from '../../session/SessionContext';
import { CATEGORIES, type CategoryId } from '../../types/transaction';
import { type ThemePalette, radius, spacing, typography } from '../../theme';
import { ActionCard } from '../planner/ActionCard';
import { PressableScale } from '../PressableScale';
import { AiChatMessageBubble } from './AiChatMessageBubble';
import { ChatConsentModal, CHAT_SCOPE_LABELS } from './ChatConsentModal';

export interface AiChatboxScreenProps {
  userName?: string;
  onBack?: () => void;
  client?: Pick<CarentaApiClient, 'sendChatMessage' | 'resolveChatConsent' | 'closeChat'>;
}

export function AiChatboxScreen({
  userName: givenUserName,
  onBack,
  client: injectedClient,
}: AiChatboxScreenProps) {
  const { palette } = useThemeMode();
  const styles = useMemo(() => createStyles(palette), [palette]);
  const auth = useOptionalAuth();
  const session = useOptionalSession();
  const ledger = useOptionalLedger();
  const appActions = useAppActions();
  const userName = givenUserName ?? givenName(session?.profile?.fullName);
  const client = injectedClient ?? (auth?.isApiConfigured && (auth.status === 'authenticated' || auth.status === 'local_dev') ? auth.apiClient : undefined);
  const nextIdRef = useRef(1);
  // Makes the write key of each proposal unique across chats, and stable within this one.
  const [chatId] = useState(() => `chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`);
  const conversationRef = useRef<string | undefined>(undefined);
  const activeRequest = useRef<AbortController | null>(null);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);

  // Without a server the assistant still answers from the ledger on this device.
  const isAvailable = Boolean(client || ledger);
  /** A request that is missing one detail, completed by the next message. */
  const [openRequest, setOpenRequest] = useState<string | null>(null);

  const [messages, setMessages] = useState<readonly AiChatMessage[]>(() => [
    buildWelcomeMessage(userName),
  ]);
  const [draftInput, setDraftInput] = useState('');
  const [pending, setPending] = useState<ChatConsentPrompt | null>(null);
  const [grants, setGrants] = useState<ChatScope[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const subscription = Keyboard.addListener(showEvent, () => {
      scrollRef.current?.scrollToEnd({ animated: true });
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => () => {
    activeRequest.current?.abort();
    const conversationId = conversationRef.current;
    if (conversationId && client) void client.closeChat(conversationId).catch(() => {});
  }, [client]);

  /** Opening a screen changes nothing, so it happens at once; every other action waits on its card. */
  const openRequested = (actions: readonly AppAction[]) => {
    const target = actions.find((action) => action.type === 'navigate');
    if (!target || !appActions) return;
    Keyboard.dismiss();
    appActions.open(target);
  };

  const applyResponse = (result: ChatTurnResponse) => {
    conversationRef.current = result.conversation_id;
    setGrants(result.granted_scopes);
    if (result.status === 'consent_required') {
      setPending(result.consent);
    } else {
      const text = result.text;
      if (text === null) throw new Error('Gemini chưa trả về câu trả lời.');
      setPending(null);
      const context = appActions?.context;
      const actions = context
        ? (result.actions ?? [])
            .map((action) => fromChatAction(action, context))
            .filter((action): action is AppAction => action !== null)
        : [];
      setMessages((prev) => [...prev, {
        id: `ai-reply-${nextIdRef.current++}`,
        sender: 'assistant',
        text,
        timestampLabel: 'Vừa xong',
        ...(actions.length > 0 ? { actions } : {}),
        breakdown: result.category_breakdown.map((item) => ({
          categoryId: item.category,
          label: CATEGORIES[item.category as CategoryId]?.name ?? item.category,
          amountVnd: item.amount,
          sharePct: item.share_pct,
          ratio: Math.max(0.05, item.share_pct / 100),
          shortAmount: formatShortVnd(item.amount),
        })),
      }]);
      openRequested(actions);
    }
  };

  const runRequest = async (request: (signal: AbortSignal) => Promise<void>) => {
    if (activeRequest.current) return;
    const controller = new AbortController();
    activeRequest.current = controller;
    setBusy(true);
    setError(null);
    try {
      await request(controller.signal);
    } catch (err) {
      if (!controller.signal.aborted) setError(formatApiError(err, 'Gemini chưa thể phản hồi. Vui lòng thử lại.'));
    } finally {
      if (activeRequest.current === controller) {
        activeRequest.current = null;
        if (!controller.signal.aborted) setBusy(false);
      }
    }
  };

  const say = (text: string, extra?: Pick<AiChatMessage, 'actions'>) =>
    setMessages((prev) => [
      ...prev,
      { id: `ai-reply-${nextIdRef.current++}`, sender: 'assistant', text, timestampLabel: 'Vừa xong', ...extra },
    ]);

  /** Handles a request to do something in the app. Returns false when it is a question to answer. */
  const actOn = (text: string): boolean => {
    if (!appActions) return false;
    const { context } = appActions;
    const joined = openRequest ? interpretCommand(`${openRequest} ${text}`, context) : null;
    const result = joined?.type === 'action' ? joined : interpretCommand(text, context);
    setOpenRequest(result?.type === 'ask' ? result.text : null);
    if (!result) return false;
    if (result.type === 'ask') {
      say(result.question);
      return true;
    }
    const { action } = result;
    say(introduceAction(action), { actions: [action] });
    openRequested([action]);
    return true;
  };

  const submitQuestion = async (rawQuestion: string) => {
    const trimmed = rawQuestion.trim();
    if (!trimmed || !isAvailable || pending || activeRequest.current) {
      return;
    }

    const seq = nextIdRef.current++;
    const userMessage: AiChatMessage = {
      id: `user-msg-${seq}`,
      sender: 'user',
      text: trimmed,
      timestampLabel: 'Vừa xong',
      statusLabel: 'Đã gửi',
    };
    setMessages((prev) => [...prev, userMessage]);
    setDraftInput('');
    setError(null);
    if (actOn(trimmed)) return;
    if (!client) {
      if (!ledger) return;
      const reply = buildAiChatReply(
        trimmed,
        {
          transactions: ledger.transactions,
          availableBalance: ledger.safeToSpend,
          dailyBudgetLimit: ledger.dailyBudgetLimit,
          todaySpentVnd: ledger.spentToday,
          onboardingProfile: ledger.onboardingProfile,
        },
        `ai-reply-${nextIdRef.current++}`
      );
      setMessages((prev) => [...prev, reply]);
      return;
    }
    await runRequest(async (signal) => {
      try {
        const result = await client.sendChatMessage({ conversation_id: conversationRef.current, message: trimmed }, { signal });
        if (!signal.aborted) applyResponse(result);
      } catch (err) {
        if (!signal.aborted) {
          setMessages((prev) => prev.filter((message) => message.id !== userMessage.id));
          setDraftInput(trimmed);
        }
        throw err;
      }
    });
  };

  const resolveConsent = async (decision: ChatConsentDecision) => {
    if (!client || !pending || !conversationRef.current) return;
    const conversationId = conversationRef.current;
    await runRequest(async (signal) => {
      const result = await client.resolveChatConsent({ conversation_id: conversationId, request_id: pending.request_id, decision }, { signal });
      if (!signal.aborted) applyResponse(result);
    });
  };

  const resetChat = async () => {
    setOpenRequest(null);
    if (!client) {
      setMessages([buildWelcomeMessage(userName)]);
      setDraftInput('');
      return;
    }
    await runRequest(async (signal) => {
      if (conversationRef.current) await client.closeChat(conversationRef.current, { signal });
      if (signal.aborted) return;
      conversationRef.current = undefined;
      setPending(null);
      setGrants([]);
      setMessages([buildWelcomeMessage(userName)]);
      setDraftInput('');
    });
  };

  const canInteract = isAvailable && !busy && !pending;
  const canSend = canInteract && draftInput.trim().length > 0;

  return (
    <SafeAreaView testID="ai-chat-screen" edges={['top', 'bottom']} style={styles.safeArea}>
      {/* Top Bar */}
      <View style={styles.header}>
        <BackButton onPress={onBack} testID="ai-chat-back-button" />

        <View style={styles.headerCenter}>
          <Text accessibilityRole="header" style={styles.headerTitle}>
            Trợ lý tài chính AI
          </Text>
          <View style={styles.statusRow}>
            <View style={styles.onlineDot} />
            <Text style={styles.onlineLabel}>{client ? 'Gemini' : isAvailable ? 'Trợ lý trên máy' : 'Chưa kết nối'}</Text>
          </View>
        </View>

        <PressableScale testID="ai-chat-reset" accessibilityRole="button" accessibilityLabel="Thu hồi quyền và tạo cuộc trò chuyện mới" disabled={!isAvailable || busy} onPress={() => void resetChat()} style={styles.resetButton}>
          <Text style={styles.resetLabel}>Mới</Text>
        </PressableScale>
      </View>

      {grants.length > 0 && (
        <View style={styles.permissionBanner}>
          <Text style={styles.permissionNotice}>Quyền đã cấp: {grants.map((scope) => CHAT_SCOPE_LABELS[scope]).join(', ')}. Bấm Mới để thu hồi.</Text>
        </View>
      )}

      <KeyboardAvoidingView
        testID="ai-chat-keyboard-avoiding-view"
        behavior="padding"
        style={styles.flexContainer}
      >
        {!isAvailable ? (
          <View style={styles.unavailableContainer} testID="ai-chat-unavailable">
            <Text style={styles.unavailableTitle}>Chưa kết nối trợ lý Gemini</Text>
            <Text style={styles.unavailableSubtitle}>
              Cần kết nối máy chủ CARENTA để bắt đầu trò chuyện.
            </Text>
          </View>
        ) : (
          <>
            <ScrollView
              ref={scrollRef}
              testID="ai-chat-messages-scroll"
              onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: true })}
              contentContainerStyle={styles.messagesContent}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              <View style={styles.datePill}>
                <Text style={styles.datePillText}>Hôm nay</Text>
              </View>

              {messages.map((msg) => (
                <React.Fragment key={msg.id}>
                  <AiChatMessageBubble message={msg} />
                  {appActions
                    ? msg.actions?.map((action, index) => (
                        <ActionCard
                          key={`${msg.id}-${index}`}
                          action={action}
                          actionId={`${chatId}-${msg.id}-${index}`}
                          actions={appActions}
                          source="chat"
                        />
                      ))
                    : null}
                </React.Fragment>
              ))}
              {busy && !pending && <View style={styles.loadingRow}><ActivityIndicator color={palette.primary} /><Text style={styles.permissionNotice}>Gemini đang xử lý...</Text></View>}
              {error && !pending && <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text>}
            </ScrollView>

            {/* Quick Prompts Strip */}
            <View style={styles.quickPromptsBar}>
              <ScrollView
                testID="ai-chat-quick-prompts-scroll"
                horizontal
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={styles.quickPromptsContent}
              >
                {appActions
                  ? ACTION_CHAT_PROMPTS.map((prompt, index) => (
                      <PressableScale
                        key={prompt}
                        testID={`ai-chat-action-prompt-${index}`}
                        accessibilityRole="button"
                        accessibilityLabel={prompt}
                        disabled={!canInteract}
                        onPress={() => void submitQuestion(prompt)}
                        style={styles.promptChip}
                      >
                        <Text style={styles.promptChipText}>{prompt}</Text>
                      </PressableScale>
                    ))
                  : null}
                {QUICK_CHAT_PROMPTS.map((prompt, index) => (
                  <PressableScale
                    key={prompt}
                    testID={`ai-chat-prompt-${index}`}
                    accessibilityRole="button"
                    accessibilityLabel={prompt}
                    disabled={!canInteract}
                    onPress={() => void submitQuestion(prompt)}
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
                editable={canInteract}
                maxLength={2000}
                multiline
                submitBehavior="submit"
                onChangeText={setDraftInput}
                placeholder="Nhắn cho trợ lý..."
                placeholderTextColor={palette.textSecondary}
                returnKeyType="send"
                onSubmitEditing={() => void submitQuestion(draftInput)}
                style={styles.input}
              />
              <PressableScale
                testID="ai-chat-send-button"
                accessibilityRole="button"
                accessibilityLabel="Gửi câu hỏi"
                accessibilityState={{ disabled: !canSend }}
                disabled={!canSend}
                onPress={() => void submitQuestion(draftInput)}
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
      <ChatConsentModal prompt={pending} busy={busy} error={error} onDecision={(decision) => void resolveConsent(decision)} onReset={() => void resetChat()} />
    </SafeAreaView>
  );
}

const createStyles = (palette: ThemePalette) => StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: palette.background,
  },
  flexContainer: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 64,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: palette.borderSubtle,
    backgroundColor: palette.surface,
  },
  headerCenter: {
    alignItems: 'center',
    gap: 2,
  },
  headerTitle: {
    ...typography.heading,
    color: palette.text,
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
    backgroundColor: palette.primary,
  },
  onlineLabel: {
    ...typography.caption,
    color: palette.textSecondary,
  },
  resetButton: {
    minWidth: 48,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resetLabel: {
    ...typography.bodyBold,
    color: palette.primary,
  },
  permissionNotice: {
    ...typography.caption,
    color: palette.textSecondary,
  },
  permissionBanner: {
    backgroundColor: palette.primarySoft,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  errorText: {
    ...typography.body,
    color: palette.dangerText,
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
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.border,
  },
  datePillText: {
    ...typography.captionBold,
    color: palette.textSecondary,
  },
  quickPromptsBar: {
    paddingVertical: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: palette.border,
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
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  promptChipText: {
    ...typography.captionBold,
    color: palette.primary,
  },
  composerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: palette.border,
    backgroundColor: palette.surface,
  },
  input: {
    flex: 1,
    minHeight: 48,
    maxHeight: 120,
    borderRadius: 24,
    backgroundColor: palette.background,
    borderWidth: 1,
    borderColor: palette.border,
    paddingHorizontal: spacing.lg,
    color: palette.text,
    ...typography.body,
  },
  sendButton: {
    minWidth: 48,
    minHeight: 48,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.full,
    backgroundColor: palette.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendButtonDisabled: {
    backgroundColor: palette.surfaceAlt,
  },
  sendButtonText: {
    ...typography.bodyBold,
    color: palette.onPrimary,
  },
  sendButtonTextDisabled: {
    color: palette.textSecondary,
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
    color: palette.text,
    textAlign: 'center',
  },
  unavailableSubtitle: {
    ...typography.body,
    color: palette.textSecondary,
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.75,
  },
});

export default AiChatboxScreen;
