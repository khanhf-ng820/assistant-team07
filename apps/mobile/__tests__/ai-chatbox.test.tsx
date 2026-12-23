import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { renderRouter, waitFor } from 'expo-router/testing-library';
import React from 'react';
import { DeviceEventEmitter, Keyboard, Platform, Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import RootLayout from '../app/_layout';
import TabsLayout from '../app/(tabs)/_layout';
import MenuScreen from '../app/(tabs)/index';
import StatsScreen from '../app/(tabs)/stats';
import SavingsScreen from '../app/(tabs)/savings';
import AiChatRoute from '../app/ai-chat';
import { AiChatboxScreen } from '../src/components/ai-chat/AiChatboxScreen';
import { type ChatTurnResponse } from '../src/api/contracts';
import { LedgerProvider } from '../src/context/LedgerContext';
import { ThemeProvider, useThemeMode } from '../src/context/ThemeContext';
import { darkPalette, lightPalette } from '../src/theme';
import {
  buildAiChatReply,
  buildWelcomeMessage,
  computeTopCategoryBars,
  filterCurrentWeekTransactions,
  formatShortVnd,
  type ChatLedgerSnapshot,
} from '../src/ai-chat/chatAssistant';
import { todayInVietnam } from '../src/savings/goal';
import { type Transaction } from '../src/types/transaction';

jest.mock('expo-notifications', () => ({
  useLastNotificationResponse: jest.fn(() => null),
  clearLastNotificationResponse: jest.fn(),
  cancelScheduledNotificationAsync: jest.fn(async () => {}),
}));

const answer: ChatTurnResponse = { conversation_id: 'chat-1', granted_scopes: [], status: 'answer', text: 'Safe-to-Spend hiện là 4.500.000 ₫.', consent: null, category_breakdown: [] };

function makeChatClient(response: ChatTurnResponse = answer) {
  return {
    sendChatMessage: jest.fn(async () => response),
    resolveChatConsent: jest.fn(async () => answer),
    closeChat: jest.fn(async () => {}),
  };
}

describe('AiChatboxScreen & AiChatMessageBubble (Issue #160)', () => {
  it('fails closed with an explicit unavailable state when mounted outside LedgerProvider', async () => {
    await render(<AiChatboxScreen />);

    expect(screen.getByTestId('ai-chat-unavailable')).toBeVisible();
    expect(screen.queryByTestId('ai-chat-input')).toBeNull();
    expect(screen.queryByText(/4\.500\.000 ₫/)).toBeNull();
  });

  it('renders welcome message and online status header inside LedgerProvider', async () => {
    await render(
      <LedgerProvider>
        <AiChatboxScreen userName="Minh Anh" client={makeChatClient()} />
      </LedgerProvider>
    );

    expect(screen.getByRole('header', { name: 'Trợ lý AI' })).toBeVisible();
    expect(screen.getByText('Gemini')).toBeVisible();
    expect(screen.getByText('Hôm nay')).toBeVisible();
    expect(
      screen.getByText(
        'Chào Minh Anh! Mình là trợ lý AI của bạn. Mình lập kế hoạch, ghi thu chi, thêm hoặc rút tiết kiệm, chỉnh hạn mức, lịch chi và thói quen ngay tại đây. Thay đổi về tiền luôn chờ bạn xác nhận.'
      )
    ).toBeVisible();
  });

  it('calls onBack when tapping ai-chat-back-button', async () => {
    const onBack = jest.fn();
    await render(
      <LedgerProvider>
        <AiChatboxScreen onBack={onBack} />
      </LedgerProvider>
    );

    await fireEvent.press(screen.getByTestId('ai-chat-back-button'));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('requests explicit permission before resolving a Gemini tool request', async () => {
    const todayIso = todayInVietnam();
    const weekTx: Transaction[] = [
      {
        id: 'tx-week-1',
        amount: 65_000,
        categoryId: 'food',
        note: 'Bún bò Huế',
        date: todayIso,
        time: '12:15',
        createdAt: `${todayIso}T12:15:00Z`,
      },
      {
        id: 'tx-week-2',
        amount: 35_000,
        categoryId: 'transport',
        note: 'Grab Bike',
        date: todayIso,
        time: '08:00',
        createdAt: `${todayIso}T08:00:00Z`,
      },
    ];

    const client = makeChatClient({ conversation_id: 'chat-1', granted_scopes: [], status: 'consent_required', text: null, category_breakdown: [], consent: { request_id: 'permission-1', data: [{ scope: 'spending', label: 'Tổng hợp chi tiêu', tool_label: 'Chi tiêu theo danh mục', parameters: { start_date: todayIso, end_date: todayIso } }] } });
    client.resolveChatConsent.mockResolvedValueOnce({ ...answer, category_breakdown: [{ category: 'food', amount: 65000, share_pct: 65 }, { category: 'transport', amount: 35000, share_pct: 35 }] });
    await render(
      <LedgerProvider initialTransactions={weekTx} initialDate={todayIso}>
        <AiChatboxScreen client={client} />
      </LedgerProvider>
    );

    await fireEvent.press(screen.getByTestId('ai-chat-prompt-3'));

    expect(
      within(screen.getByTestId('ai-chat-bubble-user-msg-1')).getByText(
        'Tuần này mình tiêu nhiều nhất vào đâu?'
      )
    ).toBeVisible();
    expect(screen.getByTestId('chat-consent-modal')).toBeVisible();
    expect(client.sendChatMessage).toHaveBeenCalledWith({ conversation_id: undefined, message: 'Tuần này mình tiêu nhiều nhất vào đâu?' }, expect.objectContaining({ signal: expect.anything() }));
    expect(client.resolveChatConsent).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('chat-consent-once'));
    expect(client.resolveChatConsent).toHaveBeenCalledWith({ conversation_id: 'chat-1', request_id: 'permission-1', decision: 'once' }, expect.anything());
    expect(screen.getByText('Safe-to-Spend hiện là 4.500.000 ₫.')).toBeVisible();
    expect(screen.getByTestId('ai-chat-breakdown-card')).toBeVisible();
  });

  it('guards blank input and replies with Safe-to-Spend using unique bubble testIDs', async () => {
    await render(
      <LedgerProvider>
        <AiChatboxScreen client={makeChatClient()} />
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
      within(screen.getByTestId('ai-chat-bubble-user-msg-1')).getByText(
        'Tôi muốn hỏi tình hình tài chính?'
      )
    ).toBeVisible();
    expect(
      screen.getByText(/Safe-to-Spend hiện là 4\.500\.000 ₫/)
    ).toBeVisible();
  });

  it('meets >= 48dp touch targets for header back button, quick prompts, and composer send button', async () => {
    await render(
      <LedgerProvider>
        <AiChatboxScreen onBack={jest.fn()} client={makeChatClient()} />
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

  it('navigates from Home hub-ask-ai-button trigger to /ai-chat route', async () => {
    await renderRouter(
      {
        _layout: RootLayout,
        '(tabs)/_layout': TabsLayout,
        '(tabs)/index': MenuScreen,
        '(tabs)/stats': StatsScreen,
        '(tabs)/savings': SavingsScreen,
        'ai-chat': AiChatRoute,
      },
      { initialUrl: '/' }
    );

    expect(screen.getByRole('tab', { name: 'Menu' })).toBeSelected();
    await fireEvent.press(screen.getByTestId('hub-ask-ai-button'));

    await waitFor(() => {
      expect(screen.getByRole('header', { name: 'Trợ lý AI' })).toBeVisible();
    });
  });

  it('unit-tests pure chatAssistant builders, weekly filters, rounding, and edge cases', () => {
    expect(buildWelcomeMessage('Lan').id).toBe('ai-msg-welcome');
    expect(formatShortVnd(999_500)).toBe('1tr');
    expect(formatShortVnd(999_999)).toBe('1tr');
    expect(formatShortVnd(1_500_000)).toBe('1.5tr');
    expect(formatShortVnd(45_000)).toBe('45k');
    expect(formatShortVnd(500)).toBe('500đ');

    const mixedTx: Transaction[] = [
      {
        id: 'inc-1',
        amount: 2_000_000,
        kind: 'income',
        categoryId: 'other',
        note: 'Học bổng',
        date: '2026-12-15',
        time: '09:00',
        createdAt: '2026-12-15T09:00:00Z',
      },
      {
        id: 'old-1',
        amount: 500_000,
        categoryId: 'shopping',
        note: 'Tháng trước',
        date: '2026-11-20',
        time: '10:00',
        createdAt: '2026-11-20T10:00:00Z',
      },
      {
        id: 'wk-1',
        amount: 99_000,
        categoryId: 'food',
        note: 'Cơm trưa',
        date: '2026-12-14',
        time: '12:00',
        createdAt: '2026-12-14T12:00:00Z',
      },
      {
        id: 'wk-2',
        amount: 1_000,
        categoryId: 'transport',
        note: 'Gửi xe',
        date: '2026-12-15',
        time: '13:00',
        createdAt: '2026-12-15T13:00:00Z',
      },
    ];

    const bars = computeTopCategoryBars(mixedTx);
    expect(bars.find((b) => b.label === 'Khác')).toBeUndefined();

    const weekBars = computeTopCategoryBars(
      filterCurrentWeekTransactions(mixedTx, '2026-12-15')
    );
    expect(weekBars).toHaveLength(2);
    expect(weekBars[0]).toMatchObject({ categoryId: 'food', sharePct: 99 });
    expect(weekBars[1]).toMatchObject({ categoryId: 'transport', sharePct: 1, ratio: 0.05 });

    const baseSnapshot: ChatLedgerSnapshot = {
      transactions: mixedTx,
      availableBalance: 1_200_000,
      dailyBudgetLimit: 200_000,
      todaySpentVnd: 120_000,
      onboardingProfile: {
        monthlyAllowanceVnd: 4_000_000,
        commitments: [],
        goal: {
          title: 'Laptop',
          targetVnd: 10_000_000,
          initialSavedVnd: 3_000_000,
          deadline: '2027-03-01',
        },
        completedAt: '2026-12-15T00:00:00Z',
      },
      todayIso: '2026-12-15',
    };

    const weekReply = buildAiChatReply('Tuần này mình tiêu nhiều nhất vào đâu?', baseSnapshot);
    expect(weekReply.id).toBe('ai-reply-default');
    expect(weekReply.text).toContain('Trong tuần này');
    expect(weekReply.text).toContain('Ăn uống');
    expect(weekReply.text).not.toContain('Mua sắm');

    const emptyReply = buildAiChatReply('Tuần này mình tiêu nhiều nhất vào đâu?', {
      ...baseSnapshot,
      transactions: [],
    });
    expect(emptyReply.text).toContain('Tuần này bạn chưa có khoản chi tiêu nào');

    expect(buildAiChatReply('Chi tiêu hôm nay', baseSnapshot).text).toContain('Còn lại 80.000 ₫');
    expect(
      buildAiChatReply('Chi tiêu hôm nay', { ...baseSnapshot, todaySpentVnd: 250_000 }).text
    ).toContain('vượt hạn mức ngày 50.000 ₫');
    expect(buildAiChatReply('Còn bao nhiêu ngân sách?', baseSnapshot).text).toContain(
      'Số tiền bạn còn chi được là 1.200.000 ₫'
    );
    expect(buildAiChatReply('Gợi ý tiết kiệm', baseSnapshot).text).toContain('Mục tiêu "Laptop"');
    expect(
      buildAiChatReply('Gợi ý tiết kiệm', { ...baseSnapshot, onboardingProfile: null }).text
    ).not.toContain('Mục tiêu "');
  });

  it('switches AiChatboxScreen surface and text styles between dark and light themes', async () => {
    function ThemeSwitchHarness() {
      const { toggleMode } = useThemeMode();
      return (
        <>
          <Pressable testID="chat-theme-switch" onPress={toggleMode}>
            <Text>Toggle</Text>
          </Pressable>
          <AiChatboxScreen client={makeChatClient()} />
        </>
      );
    }

    await render(
      <ThemeProvider initialMode="dark" storage={{ getMode: async () => null, setMode: async () => {} }}>
        <ThemeSwitchHarness />
      </ThemeProvider>
    );

    expect(StyleSheet.flatten(screen.getByTestId('ai-chat-screen').props.style).backgroundColor).toBe(
      darkPalette.background
    );
    await fireEvent.press(screen.getByTestId('chat-theme-switch'));
    expect(StyleSheet.flatten(screen.getByTestId('ai-chat-screen').props.style).backgroundColor).toBe(
      lightPalette.background
    );
    expect(
      StyleSheet.flatten(screen.getByRole('header', { name: 'Trợ lý AI' }).props.style).color
    ).toBe(lightPalette.text);
  });
});

describe('AiChatboxScreen keyboard avoidance (Issue #189)', () => {
  const originalOs = Platform.OS;

  afterEach(() => {
    Platform.OS = originalOs;
    jest.restoreAllMocks();
  });

  async function fireLayout(
    view: ReturnType<typeof screen.getByTestId>,
    layout: { y: number; height: number }
  ) {
    await fireEvent(view, 'layout', {
      persist: () => {},
      nativeEvent: { layout: { x: 0, width: 390, ...layout } },
    });
  }

  async function emitKeyboard(eventName: string, screenY: number, height: number) {
    await act(async () => {
      DeviceEventEmitter.emit(eventName, {
        endCoordinates: { screenX: 0, screenY, width: 390, height },
        duration: 250,
        easing: 'keyboard',
      });
    });
  }

  it('pads the composer above the keyboard and resets cleanly on hide on Android', async () => {
    Platform.OS = 'android';
    await render(<AiChatboxScreen client={makeChatClient()} />);

    const avoidingView = screen.getByTestId('ai-chat-keyboard-avoiding-view');
    expect(within(avoidingView).getByTestId('ai-chat-input')).toBeVisible();
    expect(within(avoidingView).getByTestId('ai-chat-send-button')).toBeVisible();

    // frame bottom (112 + 698 = 810) minus keyboard top (500) = 310
    await fireLayout(avoidingView, { y: 112, height: 698 });
    await emitKeyboard('keyboardDidShow', 500, 344);
    expect(StyleSheet.flatten(avoidingView.props.style).paddingBottom).toBe(310);

    await emitKeyboard('keyboardDidHide', 844, 0);
    expect(StyleSheet.flatten(avoidingView.props.style).paddingBottom).toBe(0);
  });

  it('adds no extra padding on Android when adjustResize already shrunk the container', async () => {
    Platform.OS = 'android';
    await render(<AiChatboxScreen client={makeChatClient()} />);

    const avoidingView = screen.getByTestId('ai-chat-keyboard-avoiding-view');
    // frame bottom (112 + 388 = 500) equals keyboard top (500) -> 0 extra padding
    await fireLayout(avoidingView, { y: 112, height: 388 });
    await emitKeyboard('keyboardDidShow', 500, 344);

    expect(StyleSheet.flatten(avoidingView.props.style).paddingBottom).toBe(0);
  });

  it('pads above the keyboard on iOS accounting for header and permission banner layout y', async () => {
    Platform.OS = 'ios';
    await render(<AiChatboxScreen client={makeChatClient()} />);

    const avoidingView = screen.getByTestId('ai-chat-keyboard-avoiding-view');
    // frame bottom (152 + 658 = 810) minus keyboard top (508) = 302
    await fireLayout(avoidingView, { y: 152, height: 658 });
    await emitKeyboard('keyboardWillShow', 508, 336);
    expect(StyleSheet.flatten(avoidingView.props.style).paddingBottom).toBe(302);

    await emitKeyboard('keyboardWillHide', 844, 0);
    expect(StyleSheet.flatten(avoidingView.props.style).paddingBottom).toBe(0);
  });

  it('scrolls messages to the end when the keyboard opens and removes the listener on unmount', async () => {
    Platform.OS = 'android';
    const scrollToEndSpy = jest.spyOn(ScrollView.prototype, 'scrollToEnd').mockImplementation(() => {});
    const removeSpy = jest.fn();
    const originalAddListener = Keyboard.addListener.bind(Keyboard);
    const addListenerSpy = jest.spyOn(Keyboard, 'addListener').mockImplementation((eventName, listener) => {
      const sub = originalAddListener(eventName, listener);
      return {
        remove: () => {
          removeSpy(eventName);
          sub.remove();
        },
      };
    });

    const { unmount } = await render(<AiChatboxScreen client={makeChatClient()} />);
    expect(addListenerSpy).toHaveBeenCalledWith('keyboardDidShow', expect.any(Function));

    await emitKeyboard('keyboardDidShow', 500, 344);
    expect(scrollToEndSpy).toHaveBeenCalledWith({ animated: true });

    await unmount();
    expect(removeSpy).toHaveBeenCalledWith('keyboardDidShow');
  });

  it('persists taps on both the messages list and quick-prompts strip while the keyboard is open', async () => {
    await render(<AiChatboxScreen client={makeChatClient()} />);

    expect(screen.getByTestId('ai-chat-messages-scroll').props.keyboardShouldPersistTaps).toBe(
      'handled'
    );
    expect(screen.getByTestId('ai-chat-quick-prompts-scroll').props.keyboardShouldPersistTaps).toBe(
      'handled'
    );
  });
});
