import { fireEvent, render, screen, within } from '@testing-library/react-native';
import React from 'react';
import { StyleSheet } from 'react-native';
import { AiChatboxScreen } from '../src/components/ai-chat/AiChatboxScreen';
import { LedgerProvider } from '../src/context/LedgerContext';

describe('AiChatboxScreen & AiChatMessageBubble (Issue #160)', () => {
  it('renders welcome message and online status header', async () => {
    await render(
      <LedgerProvider>
        <AiChatboxScreen userName="Minh Anh" />
      </LedgerProvider>
    );

    expect(screen.getByRole('header', { name: 'Trợ lý tài chính AI' })).toBeVisible();
    expect(screen.getByText('Đang hoạt động')).toBeVisible();
    expect(screen.getByText('Hôm nay')).toBeVisible();
    expect(
      screen.getByText(
        'Chào Minh Anh! Mình có thể giúp bạn xem chi tiêu, nhắc ngân sách hoặc gợi ý tiết kiệm. Bạn cần gì hôm nay?'
      )
    ).toBeVisible();
  });

  it('appends user prompt and AI breakdown reply when tapping top-category quick prompt', async () => {
    await render(
      <LedgerProvider>
        <AiChatboxScreen />
      </LedgerProvider>
    );

    await fireEvent.press(screen.getByTestId('ai-chat-prompt-3'));

    expect(
      within(screen.getByTestId('ai-chat-bubble-user')).getByText(
        'Tuần này mình tiêu nhiều nhất vào đâu?'
      )
    ).toBeVisible();
    expect(screen.getByTestId('ai-chat-breakdown-card')).toBeVisible();
    expect(screen.getByText('Vừa xong · Đã xem')).toBeVisible();
  });

  it('guards blank input and replies to custom user questions', async () => {
    await render(
      <LedgerProvider>
        <AiChatboxScreen />
      </LedgerProvider>
    );

    const sendButton = screen.getByTestId('ai-chat-send-button');
    expect(sendButton).toBeDisabled();

    await fireEvent.changeText(screen.getByTestId('ai-chat-input'), '   ');
    expect(sendButton).toBeDisabled();

    await fireEvent.changeText(
      screen.getByTestId('ai-chat-input'),
      'Tôi muốn hỏi tình hình tài chính?'
    );
    expect(sendButton).toBeEnabled();
    await fireEvent.press(sendButton);

    expect(
      within(screen.getByTestId('ai-chat-bubble-user')).getByText(
        'Tôi muốn hỏi tình hình tài chính?'
      )
    ).toBeVisible();
    expect(
      screen.getByText(/Tổng số dư khả dụng hiện là 4\.500\.000 ₫/)
    ).toBeVisible();
  });

  it('meets >= 48dp touch targets for header back button, quick prompts, and composer send button', async () => {
    await render(
      <LedgerProvider>
        <AiChatboxScreen />
      </LedgerProvider>
    );

    for (const testID of [
      'ai-chat-back-button',
      'ai-chat-prompt-0',
      'ai-chat-prompt-1',
      'ai-chat-prompt-2',
      'ai-chat-prompt-3',
      'ai-chat-send-button',
    ]) {
      const style = StyleSheet.flatten(screen.getByTestId(testID).props.style);
      expect(style.minHeight).toBeGreaterThanOrEqual(48);
      expect(style.minWidth).toBeGreaterThanOrEqual(48);
    }
  });
});
