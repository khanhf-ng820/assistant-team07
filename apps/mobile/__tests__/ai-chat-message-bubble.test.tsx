import { render, screen, within } from '@testing-library/react-native';
import React from 'react';
import { StyleSheet } from 'react-native';
import { type AiChatMessage } from '../src/ai-chat/chatAssistant';
import { AiChatMessageBubble } from '../src/components/ai-chat/AiChatMessageBubble';
import { ThemeProvider } from '../src/context/ThemeContext';
import { darkPalette, fontFamilies, lightPalette, type ThemeMode } from '../src/theme';

const noopThemeStorage = {
  getMode: async () => null,
  setMode: async () => {},
};

function renderBubble(message: AiChatMessage, mode: ThemeMode = 'light') {
  return render(
    <ThemeProvider initialMode={mode} storage={noopThemeStorage}>
      <AiChatMessageBubble message={message} />
    </ThemeProvider>
  );
}

describe('AiChatMessageBubble Markdown rendering (Issue #181)', () => {
  it('renders bold, italic, underscore italic, and inline code for assistant messages with raw markers stripped', async () => {
    const message: AiChatMessage = {
      id: 'ai-inline',
      sender: 'assistant',
      text: 'Chi tiêu **cao hơn**, *lưu ý* _ngân sách_, mã `FOOD_01`.',
      timestampLabel: '10:00',
    };

    await renderBubble(message, 'light');

    const bubble = screen.getByTestId('ai-chat-bubble-ai-inline');
    expect(within(bubble).queryByText(/\*\*|\*|_ngân|`/)).toBeNull();

    const boldStyle = StyleSheet.flatten(within(bubble).getByText('cao hơn').props.style);
    expect(boldStyle.fontWeight).toBe('700');

    const starItalicStyle = StyleSheet.flatten(within(bubble).getByText('lưu ý').props.style);
    expect(starItalicStyle.fontStyle).toBe('italic');

    const underItalicStyle = StyleSheet.flatten(within(bubble).getByText('ngân sách').props.style);
    expect(underItalicStyle.fontStyle).toBe('italic');

    const codeStyle = StyleSheet.flatten(within(bubble).getByText('FOOD_01').props.style);
    expect(codeStyle.fontFamily).toBe(fontFamilies.mono);
    expect(codeStyle.backgroundColor).toBe(lightPalette.primarySoft);
    expect(codeStyle.color).toBe(lightPalette.primaryDark);
  });

  it('renders headings, bullet lists, and numbered lists with nested inline formatting', async () => {
    const message: AiChatMessage = {
      id: 'ai-blocks',
      sender: 'assistant',
      text: [
        '# Báo cáo tuần',
        '## Chi tiết',
        '### Gợi ý',
        '- **Ăn uống:** 150.000 ₫',
        '* Đi lại: 50.000 ₫',
        '• Khác: `20.000đ`',
        '1. Giảm trà sữa',
        '2. **Đi xe buýt**',
      ].join('\n'),
      timestampLabel: '10:01',
    };

    await renderBubble(message, 'light');

    const bubble = screen.getByTestId('ai-chat-bubble-ai-blocks');
    expect(within(bubble).queryByText(/^#/)).toBeNull();
    expect(within(bubble).queryByText(/\*\*/)).toBeNull();

    expect(StyleSheet.flatten(within(bubble).getByText('Báo cáo tuần').props.style).fontWeight).toBe('700');
    expect(StyleSheet.flatten(within(bubble).getByText('Chi tiết').props.style).fontWeight).toBe('700');
    expect(StyleSheet.flatten(within(bubble).getByText('Gợi ý').props.style).fontWeight).toBe('700');

    expect(within(bubble).getAllByText('•')).toHaveLength(3);
    expect(within(bubble).getByText('1.')).toBeVisible();
    expect(within(bubble).getByText('2.')).toBeVisible();

    expect(StyleSheet.flatten(within(bubble).getByText('Ăn uống:').props.style).fontWeight).toBe('700');
    expect(StyleSheet.flatten(within(bubble).getByText('Đi xe buýt').props.style).fontWeight).toBe('700');
    expect(within(bubble).getByText('20.000đ')).toBeVisible();
  });

  it('sizes numbered markers to the longest marker and hides the measuring text', async () => {
    await renderBubble({
      id: 'ai-number-width',
      sender: 'assistant',
      text: '1. Khoản đầu\n100. Khoản cuối',
      timestampLabel: '10:02',
    });

    const bubble = within(screen.getByTestId('ai-chat-bubble-ai-number-width'));
    expect(bubble.getByText('1.')).toBeVisible();
    expect(bubble.getByText('100.')).toBeVisible();
    expect(bubble.getAllByText('100.', { includeHiddenElements: true })).toHaveLength(3);
  });

  it('renders user messages verbatim as plain text without Markdown parsing', async () => {
    const message: AiChatMessage = {
      id: 'user-raw',
      sender: 'user',
      text: '**bold** 2 * 50k _keep_ - item',
      timestampLabel: '10:02',
      statusLabel: 'Đã gửi',
    };

    await renderBubble(message, 'light');

    const bubble = screen.getByTestId('ai-chat-bubble-user-raw');
    expect(within(bubble).getByText('**bold** 2 * 50k _keep_ - item')).toBeVisible();
    expect(within(bubble).getByText('10:02 · Đã gửi')).toBeVisible();
  });

  it('renders edge cases safely without dropping text or throwing', async () => {
    const cases = [
      '**unfinished',
      '2 * 50.000đ',
      '50_000',
      'Plain assistant text',
      '',
    ];

    for (let idx = 0; idx < cases.length; idx += 1) {
      const text = cases[idx];
      await renderBubble(
        {
          id: `edge-${idx}`,
          sender: 'assistant',
          text,
          timestampLabel: '10:03',
        },
        'light'
      );
      const bubble = screen.getByTestId(`ai-chat-bubble-edge-${idx}`);
      if (text.length > 0) {
        expect(within(bubble).getByText(text)).toBeVisible();
      } else {
        expect(within(bubble).getByText('10:03')).toBeVisible();
      }
    }
  });

  it('applies dark and light palette colors consistently for Markdown tokens and markers', async () => {
    const message: AiChatMessage = {
      id: 'ai-themed',
      sender: 'assistant',
      text: '## Mục tiêu\n- **Tiết kiệm:** `50.000đ`',
      timestampLabel: '10:04',
    };

    await renderBubble(message, 'dark');
    let bubble = screen.getByTestId('ai-chat-bubble-ai-themed');
    expect(StyleSheet.flatten(within(bubble).getByText('Mục tiêu').props.style).color).toBe(
      darkPalette.text
    );
    expect(StyleSheet.flatten(within(bubble).getByText('•').props.style).color).toBe(
      darkPalette.primary
    );
    const darkCodeStyle = StyleSheet.flatten(within(bubble).getByText('50.000đ').props.style);
    expect(darkCodeStyle.backgroundColor).toBe(darkPalette.primarySoft);
    expect(darkCodeStyle.color).toBe(darkPalette.primaryDark);

    await renderBubble({ ...message, id: 'ai-themed-light' }, 'light');
    bubble = screen.getByTestId('ai-chat-bubble-ai-themed-light');
    expect(StyleSheet.flatten(within(bubble).getByText('Mục tiêu').props.style).color).toBe(
      lightPalette.text
    );
    expect(StyleSheet.flatten(within(bubble).getByText('•').props.style).color).toBe(
      lightPalette.primary
    );
    const lightCodeStyle = StyleSheet.flatten(within(bubble).getByText('50.000đ').props.style);
    expect(lightCodeStyle.backgroundColor).toBe(lightPalette.primarySoft);
    expect(lightCodeStyle.color).toBe(lightPalette.primaryDark);
  });

  it('preserves testID, breakdown card, and metadata alongside formatted Markdown', async () => {
    const message: AiChatMessage = {
      id: 'ai-with-breakdown',
      sender: 'assistant',
      text: '**Tổng chi:** `100.000đ`',
      timestampLabel: '10:05',
      statusLabel: 'Đã phân tích',
      breakdown: [
        {
          categoryId: 'food',
          label: 'Ăn uống',
          amountVnd: 100_000,
          sharePct: 100,
          ratio: 1,
          shortAmount: '100k',
        },
      ],
    };

    await renderBubble(message, 'light');

    const bubble = screen.getByTestId('ai-chat-bubble-ai-with-breakdown');
    expect(within(bubble).getByTestId('ai-chat-breakdown-card')).toBeVisible();
    expect(within(bubble).getByText('Ăn uống')).toBeVisible();
    expect(within(bubble).getByText('100k')).toBeVisible();
    expect(within(bubble).getByText('10:05 · Đã phân tích')).toBeVisible();
  });
});
