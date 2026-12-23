import { usePathname, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Animated, Keyboard, PanResponder, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useOptionalAuth } from '../../auth/AuthContext';
import { useOptionalLedger } from '../../context/LedgerContext';
import { useThemeMode } from '../../context/ThemeContext';
import { useOptionalVoiceCapture } from '../../context/VoiceCaptureContext';
import type { AssistantBubbleSettings } from '../../session/documents';
import { useOptionalSession } from '../../session/SessionContext';
import { shadows } from '../../theme';
import { AppIcon } from '../AppIcon';

export const BUBBLE_SIZE = 56;
const EDGE_GAP = 8;
/** Keeps the bubble above the tab bar and its round + button. */
const BOTTOM_GAP = 96;
const DRAG_THRESHOLD = 6;
/** Screens where the bubble would cover a camera or be the same as what is open. */
const HIDDEN_ON = ['/ai-chat', '/capture', '/onboarding'];

export const VOICE_NEEDS_SERVER = 'Nói với trợ lý cần kết nối máy chủ. Bạn nhắn tin hoặc dùng micro trên bàn phím nhé.';

interface Area {
  readonly width: number;
  readonly top: number;
  readonly bottom: number;
}

/** Where the bubble rests for saved settings, always inside the free area of this screen. */
export function restingPlace({ side, offset }: Pick<AssistantBubbleSettings, 'side' | 'offset'>, area: Area) {
  const ratio = Math.min(1, Math.max(0, offset));
  return {
    x: side === 'left' ? EDGE_GAP : area.width - BUBBLE_SIZE - EDGE_GAP,
    y: area.top + ratio * Math.max(0, area.bottom - area.top),
  };
}

/** The nearest side and height for the place where the bubble was dropped. */
export function settingsForDrop(x: number, y: number, area: Area): Pick<AssistantBubbleSettings, 'side' | 'offset'> {
  const free = Math.max(1, area.bottom - area.top);
  return {
    side: x + BUBBLE_SIZE / 2 < area.width / 2 ? 'left' : 'right',
    offset: Math.min(1, Math.max(0, (y - area.top) / free)),
  };
}

function useKeyboardVisible(): boolean {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setVisible(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setVisible(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return visible;
}

/** Floating access to the assistant: tap to chat, hold to speak, drag to move. Hidden in Hồ sơ → Cài đặt. */
export function AssistantBubble() {
  const pathname = usePathname();
  const session = useOptionalSession();
  const isVoiceOpen = useOptionalVoiceCapture()?.isVoiceCaptureOpen ?? false;
  const isTyping = useKeyboardVisible();
  const settings = session?.assistantBubble;
  const save = session?.setAssistantBubble;
  const move = useCallback(
    (place: Pick<AssistantBubbleSettings, 'side' | 'offset'>) => void save?.(place).catch(() => {}),
    [save]
  );
  if (!session || !settings?.visible || isVoiceOpen || isTyping) return null;
  if (HIDDEN_ON.some((route) => pathname === route || pathname.startsWith(`${route}/`))) return null;
  return <Bubble settings={settings} onMove={move} />;
}

function Bubble({ settings, onMove }: {
  settings: AssistantBubbleSettings; onMove: (place: Pick<AssistantBubbleSettings, 'side' | 'offset'>) => void;
}) {
  const router = useRouter();
  const { palette } = useThemeMode();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const auth = useOptionalAuth();
  const voice = useOptionalVoiceCapture();
  const ledger = useOptionalLedger();
  const top = insets.top + EDGE_GAP;
  const bottom = Math.max(top, height - insets.bottom - BOTTOM_GAP - BUBBLE_SIZE);
  const { side, offset } = settings;
  const place = useMemo(() => restingPlace({ side, offset }, { width, top, bottom }), [bottom, offset, side, top, width]);
  const [drag] = useState(() => new Animated.ValueXY({ x: 0, y: 0 }));
  const [isDragging, setIsDragging] = useState(false);

  // The saved place includes the drag, so the drag itself starts from zero again.
  useEffect(() => {
    drag.setValue({ x: 0, y: 0 });
  }, [drag, place]);

  // Rebuilt only when the resting place changes, which never happens in the middle of a drag.
  const responder = useMemo(() => {
    const area: Area = { width, top, bottom };
    const finish = (dx: number, dy: number) => {
      setIsDragging(false);
      const next = settingsForDrop(place.x + dx, place.y + dy, area);
      const target = restingPlace(next, area);
      Animated.spring(drag, {
        toValue: { x: target.x - place.x, y: target.y - place.y }, useNativeDriver: false, speed: 24, bounciness: 6,
      }).start(({ finished }) => {
        if (finished) onMove(next);
      });
    };
    return PanResponder.create({
      // Small movements stay a tap; the press is taken over only when it becomes a drag.
      onMoveShouldSetPanResponderCapture: (_, { dx, dy }) => Math.hypot(dx, dy) > DRAG_THRESHOLD,
      onPanResponderGrant: () => {
        drag.stopAnimation();
        setIsDragging(true);
      },
      onPanResponderMove: (_, { dx, dy }) => drag.setValue({ x: dx, y: dy }),
      onPanResponderRelease: (_, { dx, dy }) => finish(dx, dy),
      onPanResponderTerminate: (_, { dx, dy }) => finish(dx, dy),
    });
  }, [bottom, drag, onMove, place, top, width]);

  const speak = () => {
    if (!voice || !auth?.isApiConfigured) {
      ledger?.showSuccessToast(VOICE_NEEDS_SERVER);
      return;
    }
    voice.openVoiceCommand((text) => router.push({ pathname: '/ai-chat', params: { say: text } }));
  };

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      <Animated.View
        {...responder.panHandlers}
        style={[
          styles.bubble,
          shadows.floating,
          { left: place.x, top: place.y, backgroundColor: palette.primary, shadowColor: palette.shadow, borderColor: palette.surface },
          isDragging && styles.dragging,
          { transform: drag.getTranslateTransform() },
        ]}
      >
        <Pressable
          testID="assistant-bubble"
          accessibilityRole="button"
          accessibilityLabel="Trợ lý AI"
          accessibilityHint="Chạm để nhắn tin, giữ để nói, kéo để di chuyển"
          accessibilityActions={[{ name: 'longpress', label: 'Nói với trợ lý' }]}
          onAccessibilityAction={({ nativeEvent }) => {
            if (nativeEvent.actionName === 'longpress') speak();
          }}
          delayLongPress={350}
          onPress={() => router.push('/ai-chat')}
          onLongPress={speak}
          style={styles.press}
        >
          <AppIcon name="spark" size={26} color={palette.onPrimary} />
        </Pressable>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  bubble: {
    position: 'absolute', width: BUBBLE_SIZE, height: BUBBLE_SIZE, borderRadius: BUBBLE_SIZE / 2, borderWidth: 2,
  },
  dragging: { opacity: 0.85 },
  press: { flex: 1, borderRadius: BUBBLE_SIZE / 2, alignItems: 'center', justifyContent: 'center' },
});
