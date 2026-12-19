import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { type AiChatMessage } from '../../ai-chat/chatAssistant';
import { useThemeMode } from '../../context/ThemeContext';
import { type ThemePalette, radius, spacing, typography } from '../../theme';

export interface AiChatMessageBubbleProps {
  message: AiChatMessage;
}

export function AiChatMessageBubble({ message }: AiChatMessageBubbleProps) {
  const { palette } = useThemeMode();
  const styles = useMemo(() => createStyles(palette), [palette]);
  const isUser = message.sender === 'user';

  return (
    <View
      testID={`ai-chat-bubble-${message.id}`}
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

const createStyles = (palette: ThemePalette) => StyleSheet.create({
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
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.border,
  },
  userBubble: {
    backgroundColor: palette.primary,
  },
  assistantText: {
    ...typography.body,
    color: palette.text,
    lineHeight: 21,
  },
  userText: {
    ...typography.bodyBold,
    color: palette.onPrimary,
    lineHeight: 21,
  },
  breakdownCard: {
    marginTop: spacing.xs,
    backgroundColor: palette.background,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: palette.border,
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
    color: palette.textSecondary,
    width: 72,
  },
  barTrack: {
    flex: 1,
    height: 8,
    borderRadius: radius.full,
    backgroundColor: palette.surfaceAlt,
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    borderRadius: radius.full,
    backgroundColor: palette.primary,
  },
  barAmount: {
    ...typography.captionBold,
    color: palette.text,
    minWidth: 38,
    textAlign: 'right',
  },
  metaText: {
    ...typography.caption,
    color: palette.textSecondary,
    fontSize: 11,
  },
  metaTextUser: {
    textAlign: 'right',
  },
});

export default AiChatMessageBubble;
