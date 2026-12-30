import { Platform } from 'react-native';
import { getAppUsage, isAppUsageAvailable, isAppUsageGranted, openAppUsageSettings } from '../modules/app-usage/src';
import { parseSpendingCoach } from '../src/api/contracts';
import { coachRouteOf } from '../src/coach/notifications';

const mockNative = jest.fn();
jest.mock('expo', () => ({ ...jest.requireActual('expo'), requireOptionalNativeModule: () => mockNative() }));

describe('the spending-coach answer', () => {
  const answer = { kind: 'digest', decision: 'notify', title: 'Tuần này đúng ngân sách', body: 'b', topic: null };
  it('accepts a full answer and one without text', () => {
    expect(parseSpendingCoach(answer)).toEqual(answer);
    expect(parseSpendingCoach({ kind: 'meal_check', decision: 'skip' })).toEqual({ kind: 'meal_check', decision: 'skip', title: null, body: null, topic: null });
  });
  it.each([{ kind: 'other' }, { decision: 'maybe' }, { title: 5 }])('rejects %p', (change) => {
    expect(() => parseSpendingCoach({ ...answer, ...change })).toThrow();
  });
});

it('opens only screens it knows from a notification', () => {
  expect(coachRouteOf({ route: '/reports' })).toBe('/reports');
  expect(coachRouteOf({ route: 'https://example.com' })).toBeNull();
  expect(coachRouteOf(undefined)).toBeNull();
});

describe('app usage bridge', () => {
  const original = Platform.OS;
  afterEach(() => { Platform.OS = original; });

  it('answers calmly where the native module does not exist', async () => {
    Platform.OS = 'android';
    mockNative.mockReturnValue(null);
    expect(isAppUsageAvailable()).toBe(false);
    expect(await isAppUsageGranted()).toBe(false);
    expect(await openAppUsageSettings()).toBe(false);
    expect(await getAppUsage(7)).toEqual([]);
  });

  it('passes on only the known groups', async () => {
    Platform.OS = 'android';
    const item = { apps: ['1', '2', '3', '4', '5', '6'], minutes: 30, nightMinutes: 5, opens: 2 };
    mockNative.mockReturnValue({ getUsage: async () => [{ ...item, group: 'game' }, { ...item, group: 'chat' }] });
    expect(await getAppUsage(7)).toEqual([{ group: 'game', apps: ['1', '2', '3', '4', '5'], minutes: 30, night_minutes: 5, opens: 2 }]);
  });
});
