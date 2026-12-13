import { useRouter } from 'expo-router';
import React from 'react';
import { ProfileScreen } from '../src/components/profile/ProfileScreen';

export default function ProfileRoute() {
  const router = useRouter();

  return (
    <ProfileScreen
      onBack={() => router.back()}
      onNavigate={(route) => router.push(route)}
    />
  );
}
