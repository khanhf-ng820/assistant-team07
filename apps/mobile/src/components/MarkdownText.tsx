import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import {
  type MarkdownBlock,
  type MarkdownInlineToken,
  parseChatMarkdown,
} from '../ai-chat/chatMarkdown';
import { useThemeMode } from '../context/ThemeContext';
import { type ThemePalette, fontFamilies, spacing, typography } from '../theme';

/** Text written by Gemini: shows bold, lists and headings instead of their Markdown marks. */
export function MarkdownText({ text }: { text: string }) {
  const { palette } = useThemeMode();
  const styles = useMemo(() => createStyles(palette), [palette]);
  const blocks = useMemo(() => parseChatMarkdown(text), [text]);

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

  if (blocks.length === 0) return <Text style={styles.assistantText}>{text}</Text>;
  return (
    <View style={styles.markdownContainer}>
      {blocks.map((block, idx) => renderMarkdownBlock(block, idx))}
    </View>
  );
}

const createStyles = (palette: ThemePalette) => StyleSheet.create({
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
  listRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.xs + 2,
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
  bulletMarker: {
    ...typography.bodyBold,
    color: palette.primary,
    width: 12,
    lineHeight: 21,
  },
  listItemText: {
    flexShrink: 1,
  },
  list: {
    gap: spacing.xs,
  },
});
