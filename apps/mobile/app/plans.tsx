import { useRouter } from 'expo-router';
import { PlansScreen } from '../src/components/planner/PlannerScreens';

export default function PlansRoute() {
  const router = useRouter();
  return <PlansScreen onBack={() => (router.canGoBack() ? router.back() : router.replace('/stats'))} />;
}
