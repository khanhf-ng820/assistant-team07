import { COACH_KINDS, COACH_SWITCHES, type CoachDocument, EMPTY_COACH } from './types';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isTime = (value: unknown) => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
const isMoment = (value: unknown) => typeof value === 'string' && !Number.isNaN(Date.parse(value));
const isText = (value: unknown) => typeof value === 'string';
const isNullableText = (value: unknown) => value === null || isText(value);

/**
 * A missing document is a new account. One that cannot be understood is an error, so the switches
 * the student set are never replaced by defaults.
 */
export function readCoachDocument(value: unknown): CoachDocument {
  if (value === null || value === undefined) return EMPTY_COACH;
  const isValid =
    isRecord(value) && value.version === 1 &&
    isRecord(value.settings) && typeof value.settings.enabled === 'boolean' && isRecord(value.settings.kinds) &&
    COACH_SWITCHES.every((kind) => typeof (value.settings as { kinds: Record<string, unknown> }).kinds[kind] === 'boolean') &&
    Array.isArray(value.mealWindows) && value.mealWindows.length === EMPTY_COACH.mealWindows.length &&
    EMPTY_COACH.mealWindows.every(({ meal }) => (value.mealWindows as unknown[]).some((item) => isRecord(item) && item.meal === meal)) &&
    value.mealWindows.every(
      (item) => isRecord(item) && isTime(item.start) && isTime(item.end) && typeof item.enabled === 'boolean' &&
        ['default', 'learned', 'user'].includes(item.source as string)
    ) &&
    Array.isArray(value.entries) &&
    value.entries.every(
      (item) => isRecord(item) && isText(item.id) && COACH_KINDS.includes(item.kind as never) && isText(item.title) &&
        isText(item.body) && isMoment(item.at) && isText(item.route) && (item.writtenBy === 'ai' || item.writtenBy === 'rules')
    ) &&
    isRecord(value.verdicts) &&
    Object.values(value.verdicts).every(
      (item) => isRecord(item) && isText(item.key) && typeof item.notify === 'boolean' && isNullableText(item.title) && isNullableText(item.body)
    ) &&
    isRecord(value.usageSent) && Object.values(value.usageSent).every(isMoment) &&
    isNullableText(value.usageCheckedOn);
  if (!isValid) throw new Error('Unsupported spending manager document');
  return value as unknown as CoachDocument;
}
