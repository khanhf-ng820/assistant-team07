import * as Notifications from 'expo-notifications';
import { CARENTA_ALERT_CHANNEL_ID, createExpoNotificationAdapter, ensureForegroundNotificationHandler } from '../notifications/localNotifications';
import { createSerialQueue } from '../storage/serialQueue';
import type { CoachEntry, CoachRoute } from './types';

export const COACH_NOTIFICATION = 'carenta-coach';
const PREFIX = `${COACH_NOTIFICATION}-`;
const ROUTES: readonly CoachRoute[] = ['/capture/manual', '/reports', '/transactions'];

const serialize = createSerialQueue();
const adapter = createExpoNotificationAdapter(async () => Notifications);
/** What this run of the app scheduled, so an unchanged reminder is not scheduled again. */
const scheduled = new Map<string, string>();

export function coachRouteOf(data: unknown): CoachRoute | null {
  const route = (data as { route?: unknown } | null | undefined)?.route;
  return ROUTES.find((item) => item === route) ?? null;
}

const contentOf = ({ title, body, kind, route, isTest }: CoachEntry) => ({
  title: isTest ? `[Thử] ${title}` : title,
  body,
  data: { kind: COACH_NOTIFICATION, coachKind: kind, route },
  sound: true,
});

/** Asks for the permission when needed. */
export async function allowCoachNotifications(): Promise<boolean> {
  const { outcome } = await adapter.requestPermissions();
  if (outcome !== 'granted') return false;
  await adapter.configureAndroidChannel();
  return true;
}

async function cancelExcept(wanted: ReadonlySet<string>) {
  for (const { identifier } of await Notifications.getAllScheduledNotificationsAsync()) {
    if (identifier.startsWith(PREFIX) && !wanted.has(identifier)) {
      await Notifications.cancelScheduledNotificationAsync(identifier);
      scheduled.delete(identifier);
    }
  }
}

/** Makes the phone hold exactly the entries that are still to come; it delivers them with the app closed. */
export function syncCoachNotifications(entries: readonly CoachEntry[], now: Date): Promise<void> {
  return serialize(async () => {
    // Without a handler the system hides a reminder that arrives while the app is open.
    ensureForegroundNotificationHandler(Notifications);
    const upcoming = entries.filter((entry) => new Date(entry.at) > now);
    await cancelExcept(new Set(upcoming.map(({ id }) => PREFIX + id)));
    for (const entry of upcoming) {
      const identifier = PREFIX + entry.id;
      const signature = JSON.stringify([entry.at, entry.title, entry.body]);
      if (scheduled.get(identifier) === signature) continue;
      await Notifications.scheduleNotificationAsync({
        identifier,
        content: contentOf(entry),
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(entry.at), channelId: CARENTA_ALERT_CHANNEL_ID, delivery: 'bestEffort',
        },
      });
      scheduled.set(identifier, signature);
    }
  });
}

export function presentCoachNotification(entry: CoachEntry): Promise<void> {
  return serialize(async () => {
    ensureForegroundNotificationHandler(Notifications);
    await Notifications.scheduleNotificationAsync({
      identifier: PREFIX + entry.id, content: contentOf(entry), trigger: { channelId: CARENTA_ALERT_CHANNEL_ID },
    });
  });
}

/** Signing out: the texts describe the student's spending, so none may arrive afterwards. */
export function cancelCoachNotifications(): Promise<void> {
  return serialize(async () => {
    scheduled.clear();
    await cancelExcept(new Set());
  });
}
