import { useRouter } from 'expo-router';
import { HabitsScreen } from '../src/components/planner/PlannerScreens';

export default function HabitsRoute() {
  const router = useRouter();
  return <HabitsScreen onBack={() => (router.canGoBack() ? router.back() : router.replace('/stats'))} />;
}
