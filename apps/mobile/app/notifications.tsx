import { useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React from 'react';
import { NotificationInboxScreen } from '../src/components/notifications/NotificationInboxScreen';

export default function NotificationsRoute() {
  const router = useRouter();

  return (
    <>
      <StatusBar style="light" />
      <NotificationInboxScreen
        onBack={() => router.back()}
        onNavigate={(route) => router.push(route)}
      />
    </>
  );
}
