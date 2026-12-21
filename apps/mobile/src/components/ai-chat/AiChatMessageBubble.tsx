import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { type AiChatMessage } from '../../ai-chat/chatAssistant';
import {
  type MarkdownBlock,
  type MarkdownInlineToken,
  parseChatMarkdown,
} from '../../ai-chat/chatMarkdown';
import { useThemeMode } from '../../context/ThemeContext';
import { type ThemePalette, fontFamilies, radius, spacing, typography } from '../../theme';

export interface AiChatMessageBubbleProps {
  message: AiChatMessage;
}

export function AiChatMessageBubble({ message }: AiChatMessageBubbleProps) {
  const { palette } = useThemeMode();
  const styles = useMemo(() => createStyles(palette), [palette]);
  const isUser = message.sender === 'user';
  const markdownBlocks = useMemo(
    () => (isUser ? [] : parseChatMarkdown(message.text)),
    [isUser, message.text]
  );

  const renderInlineTokens = (
    tokens: readonly MarkdownInlineToken[],
    keyPrefix: string
  ) =>
    tokens.map((token, idx) => {
      if (token.type === 'text') {
        return token.text;
      }
      const tokenStyle =
        token.type === 'bold'
          ? styles.inlineBold
          : token.type === 'italic'
            ? styles.inlineItalic
            : styles.inlineCode;
      return (
        <Text key={`${keyPrefix}-${idx}`} style={tokenStyle}>
          {token.text}
        </Text>
      );
    });

  const renderListRow = (
    tokens: readonly MarkdownInlineToken[],
    key: string,
    number?: { marker: string; widestMarker: string },
  ) => (
    <View key={key} style={styles.listRow}>
      {number ? (
        <View style={styles.numberColumn}>
          <Text aria-hidden style={[styles.numberMarker, styles.numberSizer]}>
            {number.widestMarker}
          </Text>
          <Text style={[styles.numberMarker, styles.numberLabel]}>{number.marker}</Text>
        </View>
      ) : (
        <Text style={styles.bulletMarker}>•</Text>
      )}
      <Text style={[styles.assistantText, styles.listItemText]}>
        {renderInlineTokens(tokens, key)}
      </Text>
    </View>
  );

  const renderMarkdownBlock = (block: MarkdownBlock, blockIdx: number) => {
    switch (block.type) {
      case 'heading': {
        const headingStyle =
          block.level === 1
            ? styles.heading1
            : block.level === 2
              ? styles.heading2
              : styles.heading3;
        return (
          <Text key={`md-b-${blockIdx}`} style={[styles.assistantText, headingStyle]}>
            {renderInlineTokens(block.tokens, `md-h-${blockIdx}`)}
          </Text>
        );
      }
      case 'bullet_list':
        return (
          <View key={`md-b-${blockIdx}`} style={styles.list}>
            {block.items.map((tokens, itemIdx) => renderListRow(tokens, `md-li-${blockIdx}-${itemIdx}`))}
          </View>
        );
      case 'numbered_list': {
        const widestMarker = block.items.reduce(
          (widest, { marker }) => (marker.length > widest.length ? marker : widest),
          '',
        );
        return (
          <View key={`md-b-${blockIdx}`} style={styles.list}>
            {block.items.map(({ marker, tokens }, itemIdx) =>
              renderListRow(tokens, `md-ol-${blockIdx}-${itemIdx}`, { marker, widestMarker }),
            )}
          </View>
        );
      }
      case 'paragraph':
        return (
          <Text key={`md-b-${blockIdx}`} style={styles.assistantText}>
            {block.lines.map((lineTokens, lineIdx) => (
              <React.Fragment key={`md-l-${blockIdx}-${lineIdx}`}>
                {lineIdx > 0 ? '\n' : null}
                {renderInlineTokens(lineTokens, `md-l-${blockIdx}-${lineIdx}`)}
              </React.Fragment>
            ))}
          </Text>
        );
    }
  };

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
        {isUser ? (
          <Text style={styles.userText}>{message.text}</Text>
        ) : markdownBlocks.length === 0 ? (
          <Text style={styles.assistantText}>{message.text}</Text>
        ) : (
          <View style={styles.markdownContainer}>
            {markdownBlocks.map((block, idx) => renderMarkdownBlock(block, idx))}
          </View>
        )}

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
  markdownContainer: {
    gap: spacing.xs + 2,
  },
  heading1: {
    fontSize: 17,
    fontWeight: '700',
    lineHeight: 24,
  },
  heading2: {
    fontSize: 16,
    fontWeight: '700',
    lineHeight: 22,
  },
  heading3: {
    fontSize: 15,
    fontWeight: '700',
    lineHeight: 21,
  },
  inlineBold: {
    fontWeight: '700',
  },
  inlineItalic: {
    fontStyle: 'italic',
  },
  inlineCode: {
    fontFamily: fontFamilies.mono,
    fontSize: 13,
    backgroundColor: palette.primarySoft,
    color: palette.primaryDark,
  },
  list: {
    gap: spacing.xs,
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.xs + 2,
  },
  bulletMarker: {
    ...typography.bodyBold,
    color: palette.primary,
    width: 12,
    lineHeight: 21,
  },
  numberColumn: {
    flexShrink: 0,
    minWidth: 18,
  },
  numberMarker: {
    ...typography.bodyBold,
    color: palette.primary,
    fontVariant: ['tabular-nums'],
    lineHeight: 21,
    textAlign: 'right',
  },
  numberSizer: {
    opacity: 0,
  },
  numberLabel: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
  listItemText: {
    flexShrink: 1,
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
