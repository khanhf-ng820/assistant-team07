import { useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React from 'react';
import { AiChatboxScreen } from '../src/components/ai-chat/AiChatboxScreen';

export default function AiChatRoute() {
  const router = useRouter();

  return (
    <>
      <StatusBar style="light" />
      <AiChatboxScreen onBack={() => router.back()} />
    </>
  );
}
