import type { SpendingCoachAppUsage, SpendingCoachMeal, SpendingCoachUsageTopic } from '../api/contracts';

export type MealId = SpendingCoachMeal;
export type UsageTopic = SpendingCoachUsageTopic;
export type AppUsage = SpendingCoachAppUsage;

export type CoachKind = 'large_transaction' | 'over_budget' | 'meal' | 'day_review' | 'digest' | 'app_usage';
export const COACH_KINDS: readonly CoachKind[] = ['large_transaction', 'over_budget', 'meal', 'day_review', 'digest', 'app_usage'];

export interface MealWindow {
  readonly meal: MealId;
  /** HH:mm in Vietnam. */
  readonly start: string;
  readonly end: string;
  readonly enabled: boolean;
  /** `default` until CARENTA has learned the time; `user` is never changed by the app. */
  readonly source: 'default' | 'learned' | 'user';
}

/** The budget warning existed before the manager and keeps its one switch in the notification settings. */
export type CoachSwitch = Exclude<CoachKind, 'over_budget'>;
export const COACH_SWITCHES = COACH_KINDS.filter((kind): kind is CoachSwitch => kind !== 'over_budget');

export interface CoachSettings {
  readonly enabled: boolean;
  readonly kinds: Readonly<Record<CoachSwitch, boolean>>;
}

export type CoachRoute = '/capture/manual' | '/reports' | '/transactions';

/** One notification: scheduled while `at` is in the future, history afterwards. */
export interface CoachEntry {
  readonly id: string;
  readonly kind: CoachKind;
  readonly title: string;
  readonly body: string;
  readonly at: string;
  readonly route: CoachRoute;
  readonly writtenBy: 'ai' | 'rules';
  readonly isTest?: boolean;
}

/** An answer of AI, reused until the expenses it was based on change. */
export interface CoachVerdict {
  readonly key: string;
  readonly notify: boolean;
  readonly title: string | null;
  readonly body: string | null;
}

export interface CoachDocument {
  readonly version: 1;
  readonly settings: CoachSettings;
  readonly mealWindows: readonly MealWindow[];
  readonly entries: readonly CoachEntry[];
  readonly verdicts: Readonly<Record<string, CoachVerdict>>;
  /** When each app-usage scenario was last reminded (ISO time). */
  readonly usageSent: Readonly<Partial<Record<UsageTopic, string>>>;
  readonly usageCheckedOn: string | null;
}

export const MEAL_LABELS: Record<MealId, string> = { breakfast: 'Bữa sáng', lunch: 'Bữa trưa', dinner: 'Bữa chiều' };

export const EMPTY_COACH: CoachDocument = {
  version: 1,
  settings: {
    enabled: false,
    // App usage needs a permission of its own, so it never starts with the others.
    kinds: { large_transaction: true, meal: true, day_review: true, digest: true, app_usage: false },
  },
  mealWindows: [
    { meal: 'breakfast', start: '06:30', end: '08:30', enabled: false, source: 'default' },
    { meal: 'lunch', start: '11:00', end: '13:00', enabled: false, source: 'default' },
    { meal: 'dinner', start: '17:30', end: '19:30', enabled: false, source: 'default' },
  ],
  entries: [],
  verdicts: {},
  usageSent: {},
  usageCheckedOn: null,
};
