import { useRouter } from 'expo-router';
import React from 'react';
import { NotificationInboxScreen } from '../src/components/notifications/NotificationInboxScreen';

export default function NotificationsRoute() {
  const router = useRouter();

  return (
    <NotificationInboxScreen
      onBack={() => router.back()}
      onNavigate={(route) => router.push(route)}
    />
  );
}
