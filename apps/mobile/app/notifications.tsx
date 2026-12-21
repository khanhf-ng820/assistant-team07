import { useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React from 'react';
import { NotificationInboxScreen } from '../src/components/notifications/NotificationInboxScreen';
import { useThemeMode } from '../src/context/ThemeContext';

export default function NotificationsRoute() {
  const router = useRouter();
  const { palette } = useThemeMode();

  return (
    <>
      <StatusBar style={palette.statusBarStyle} />
      <NotificationInboxScreen
        onBack={() => router.back()}
        onNavigate={(route) => router.push(route)}
      />
    </>
  );
}
