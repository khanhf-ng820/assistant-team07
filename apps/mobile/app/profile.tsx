import { useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React from 'react';
import { ProfileScreen } from '../src/components/profile/ProfileScreen';

export default function ProfileRoute() {
  const router = useRouter();

  return (
    <>
      <StatusBar style="light" />
      <ProfileScreen
        onBack={() => router.back()}
        onNavigate={(route) => router.push(route)}
      />
    </>
  );
}
