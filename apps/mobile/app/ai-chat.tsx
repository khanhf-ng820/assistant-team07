import { useRouter } from 'expo-router';
import React from 'react';
import { AiChatboxScreen } from '../src/components/ai-chat/AiChatboxScreen';

export default function AiChatRoute() {
  const router = useRouter();

  return (
    <AiChatboxScreen onBack={() => router.back()} />
  );
}
