import { useLocalSearchParams, useRouter } from 'expo-router';
import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AiChatboxScreen } from '../src/components/ai-chat/AiChatboxScreen';
import { useThemeMode } from '../src/context/ThemeContext';

const PEEK = 40;

/** The assistant opens as a sheet, so the student still sees the screen they are asking about. */
export default function AiChatRoute() {
  const router = useRouter();
  const { say } = useLocalSearchParams<{ say?: string }>();
  const { palette } = useThemeMode();
  const top = useSafeAreaInsets().top + PEEK;
  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));

  return (
    <View style={[styles.overlay, { backgroundColor: palette.overlay }]}>
      <Pressable accessibilityRole="button" accessibilityLabel="Đóng trợ lý" onPress={close} style={[styles.backdrop, { height: top }]} />
      <View style={[styles.sheet, { top, backgroundColor: palette.background, borderColor: palette.border }]}>
        <AiChatboxScreen onBack={close} initialRequest={say} sheetTop={top} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1 },
  backdrop: { position: 'absolute', top: 0, left: 0, right: 0 },
  sheet: {
    position: 'absolute', left: 0, right: 0, bottom: 0, borderTopLeftRadius: 24, borderTopRightRadius: 24, borderTopWidth: 1,
    overflow: 'hidden',
  },
});
