import { clearLastNotificationResponse, useLastNotificationResponse } from 'expo-notifications';
import { useRootNavigationState, useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';
import { useAuth } from '../auth/AuthContext';
import { COACH_NOTIFICATION, coachRouteOf } from '../coach/notifications';
import { cancelPlannerReminders, PLANNER_NOTIFICATION } from '../planner/reminders';
import { cancelHabitReminder, HABIT_NOTIFICATION } from './reminders';

export function HabitNotificationLink() {
  const { status } = useAuth();
  return status === 'restoring' ? null : <NotificationListener />;
}

function NotificationListener() {
  const { status, student } = useAuth();
  const owner = status === 'local_dev' ? 'local-dev' : student?.id;
  const previousOwner = useRef(owner);
  const router = useRouter();
  const navigationKey = useRootNavigationState()?.key;
  const response = useLastNotificationResponse();

  useEffect(() => {
    if (status === 'restoring') return;
    if (!owner || (previousOwner.current && previousOwner.current !== owner)) {
      void cancelHabitReminder().catch(() => {});
      void cancelPlannerReminders().catch(() => {});
    }
    previousOwner.current = owner;
  }, [owner, status]);

  useEffect(() => {
    const data = response?.notification.request.content.data;
    const kind = data?.kind;
    if (
      !owner || !navigationKey ||
      (kind !== HABIT_NOTIFICATION && kind !== PLANNER_NOTIFICATION && kind !== COACH_NOTIFICATION)
    ) {
      return;
    }
    clearLastNotificationResponse();
    if (kind === COACH_NOTIFICATION) {
      router.navigate(coachRouteOf(data) ?? '/notifications');
      return;
    }
    // The planner's cards are on Menu; the server's own habit card is on Thống kê.
    router.navigate(kind === PLANNER_NOTIFICATION ? '/' : '/stats');
  }, [navigationKey, owner, response, router]);
  return null;
}
