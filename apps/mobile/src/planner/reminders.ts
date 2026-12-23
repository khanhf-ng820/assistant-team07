import {
  cancelScheduledNotificationAsync,
  SchedulableTriggerInputTypes,
  scheduleNotificationAsync,
} from 'expo-notifications';
import { readHabitReminders, setHabitReminders } from '../habits/reminders';
import { addDays } from '../savings/goal';
import { createSerialQueue } from '../storage/serialQueue';
import type { Habit, PartOfDay } from './types';
import { weekdayOf } from './vietnamese';

export const PLANNER_NOTIFICATION = 'carenta-planner';
const CHANNEL = 'habit-reminders';
const DAYS_AHEAD = 7;
const SLOT_HOURS: Record<PartOfDay, number> = { morning: 8, noon: 12, afternoon: 17, evening: 20 };
const SLOTS = Object.keys(SLOT_HOURS) as PartOfDay[];

export interface HabitReminder {
  readonly id: string;
  readonly at: Date;
  readonly body: string;
}

/**
 * Reminders for the coming week. The phone delivers them while the app is closed, which is what
 * keeps habits useful when the hourly analysis cannot run. Amounts are left out of the lock screen.
 */
export function buildHabitReminders(habits: readonly Habit[], today: string, now: Date): HabitReminder[] {
  const result: HabitReminder[] = [];
  for (let offset = 0; offset < DAYS_AHEAD; offset += 1) {
    const date = addDays(today, offset);
    const weekday = weekdayOf(date);
    SLOTS.forEach((slot) => {
      const titles = habits
        .filter((habit) => habit.status === 'active' && habit.weekdays.includes(weekday) && (habit.partOfDay ?? 'evening') === slot)
        .map((habit) => habit.title);
      const at = new Date(`${date}T${String(SLOT_HOURS[slot]).padStart(2, '0')}:00:00+07:00`);
      if (titles.length === 0 || at <= now) return;
      const names = titles.length > 3 ? `${titles.slice(0, 3).join(', ')} và ${titles.length - 3} khoản khác` : titles.join(', ');
      result.push({ id: `carenta-planner-${offset}-${slot}`, at, body: `Hôm nay bạn có: ${names}. Mở CARENTA để ghi nhanh.` });
    });
  }
  return result;
}

const serialize = createSerialQueue();

/** The reminder setting is shared with the server's habit card on Thống kê, which uses this owner. */
export function reminderOwner(scope: string): string {
  return scope === 'local' ? 'local-dev' : scope;
}

/** Removes every planned reminder; they name the student's habits. */
export function cancelPlannerReminders(): Promise<void> {
  return serialize(async () => {
    for (let offset = 0; offset < DAYS_AHEAD; offset += 1) {
      for (const slot of SLOTS) await cancelScheduledNotificationAsync(`carenta-planner-${offset}-${slot}`);
    }
  });
}

export function syncHabitReminders(owner: string, habits: readonly Habit[], today: string): Promise<void> {
  return serialize(async () => {
    const enabled = await readHabitReminders(owner);
    const reminders = enabled ? buildHabitReminders(habits, today, new Date()) : [];
    const wanted = new Set(reminders.map(({ id }) => id));
    for (let offset = 0; offset < DAYS_AHEAD; offset += 1) {
      for (const slot of SLOTS) {
        const id = `carenta-planner-${offset}-${slot}`;
        if (!wanted.has(id)) await cancelScheduledNotificationAsync(id);
      }
    }
    for (const { id, at, body } of reminders) {
      await scheduleNotificationAsync({
        identifier: id,
        content: { title: 'CARENTA', body, data: { kind: PLANNER_NOTIFICATION } },
        trigger: { type: SchedulableTriggerInputTypes.DATE, date: at, channelId: CHANNEL, delivery: 'bestEffort' },
      });
    }
  });
}

export { readHabitReminders, setHabitReminders };
