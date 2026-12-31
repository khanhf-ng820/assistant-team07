import { useRouter } from 'expo-router';
import { CoachScreen } from '../src/components/coach/CoachScreen';

export default function CoachRoute() {
  const router = useRouter();
  return <CoachScreen onBack={() => (router.canGoBack() ? router.back() : router.replace('/stats'))} />;
}
