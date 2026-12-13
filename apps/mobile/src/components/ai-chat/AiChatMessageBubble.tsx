import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { type AiChatMessage } from '../../ai-chat/chatAssistant';
import { darkColors, radius, spacing, typography } from '../../theme';

export interface AiChatMessageBubbleProps {
  message: AiChatMessage;
}

export function AiChatMessageBubble({ message }: AiChatMessageBubbleProps) {
  const isUser = message.sender === 'user';

  return (
    <View
      testID={`ai-chat-bubble-${message.sender}`}
      style={[styles.wrapper, isUser ? styles.wrapperUser : styles.wrapperAssistant]}
    >
      <View
        style={[
          styles.bubble,
          isUser ? styles.userBubble : styles.assistantBubble,
        ]}
      >
        <Text style={isUser ? styles.userText : styles.assistantText}>
          {message.text}
        </Text>

        {message.breakdown && message.breakdown.length > 0 ? (
          <View testID="ai-chat-breakdown-card" style={styles.breakdownCard}>
            {message.breakdown.map((bar) => (
              <View key={bar.categoryId} style={styles.barRow}>
                <Text style={styles.barLabel} numberOfLines={1}>
                  {bar.label}
                </Text>
                <View style={styles.barTrack}>
                  <View
                    style={[
                      styles.barFill,
                      { width: `${Math.round(bar.ratio * 100)}%` },
                    ]}
                  />
                </View>
                <Text style={styles.barAmount}>{bar.shortAmount}</Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>

      <Text style={[styles.metaText, isUser && styles.metaTextUser]}>
        {message.statusLabel ? `${message.timestampLabel} · ${message.statusLabel}` : message.timestampLabel}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    maxWidth: '86%',
    gap: spacing.xs,
  },
  wrapperAssistant: {
    alignSelf: 'flex-start',
  },
  wrapperUser: {
    alignSelf: 'flex-end',
  },
  bubble: {
    borderRadius: radius.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    gap: spacing.sm,
  },
  assistantBubble: {
    backgroundColor: darkColors.surface,
    borderWidth: 1,
    borderColor: darkColors.border,
  },
  userBubble: {
    backgroundColor: darkColors.accent,
  },
  assistantText: {
    ...typography.body,
    color: darkColors.text,
    lineHeight: 21,
  },
  userText: {
    ...typography.bodyBold,
    color: darkColors.onAccent,
    lineHeight: 21,
  },
  breakdownCard: {
    marginTop: spacing.xs,
    backgroundColor: darkColors.background,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: darkColors.border,
    padding: spacing.sm,
    gap: spacing.sm,
  },
  barRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  barLabel: {
    ...typography.caption,
    color: darkColors.textSecondary,
    width: 72,
  },
  barTrack: {
    flex: 1,
    height: 8,
    borderRadius: radius.full,
    backgroundColor: darkColors.surfaceElevated,
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    borderRadius: radius.full,
    backgroundColor: darkColors.accent,
  },
  barAmount: {
    ...typography.captionBold,
    color: darkColors.text,
    minWidth: 38,
    textAlign: 'right',
  },
  metaText: {
    ...typography.caption,
    color: darkColors.textSecondary,
    fontSize: 11,
  },
  metaTextUser: {
    textAlign: 'right',
  },
});

export default AiChatMessageBubble;
