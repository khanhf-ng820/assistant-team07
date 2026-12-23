import { INITIAL_TRANSACTIONS } from '../src/fixtures/initialLedger';
import { EMPTY_PLANNER_DATA } from '../src/planner/types';
import { DEFAULT_STUDENT_PROFILE } from '../src/profile/studentProfile';
import { EMPTY_SESSION, readLedgerDocument, readPlannerDocument, readSessionDocument } from '../src/session/documents';

const session = { version: 1, profile: DEFAULT_STUDENT_PROFILE, signedIn: true, dailySpendTargetVnd: 150_000 };
const ledger = {
  version: 1, transactions: INITIAL_TRANSACTIONS, balanceBeforeRecordedExpenses: 9_000_000, activeGoal: null,
  unpaidCommitments: 0, savingsReserved: 0, onboardingProfile: null,
};
const habit = {
  id: 'h1', title: 'Gửi xe', categoryId: 'transport', amountVnd: null, weekdays: [2], partOfDay: null, source: 'user',
  status: 'active', updatedAt: '2026-12-01T00:00:00.000Z',
};
const planner = { ...EMPTY_PLANNER_DATA, habits: [habit] };

it('starts a new account when nothing was saved', () => {
  expect(readSessionDocument(null)).toBe(EMPTY_SESSION);
  expect(readLedgerDocument(undefined)).toBeNull();
  expect(readPlannerDocument(null)).toBe(EMPTY_PLANNER_DATA);
});

it('accepts complete documents unchanged', () => {
  expect(readSessionDocument(session)).toBe(session);
  expect(readLedgerDocument(ledger)).toBe(ledger);
  expect(readPlannerDocument(planner)).toBe(planner);
});

it.each([
  ['another version', () => readSessionDocument({ ...session, version: 2 })],
  ['a session without its sign-in state', () => readSessionDocument({ ...session, signedIn: undefined })],
  ['a profile without a name', () => readSessionDocument({ ...session, profile: { ...DEFAULT_STUDENT_PROFILE, fullName: null } })],
  ['a ledger without transactions', () => readLedgerDocument({ ...ledger, transactions: undefined })],
  ['a transaction with a text amount', () => readLedgerDocument({ ...ledger, transactions: [{ ...INITIAL_TRANSACTIONS[0], amount: '45000' }] })],
  ['a transaction in an unknown category', () => readLedgerDocument({ ...ledger, transactions: [{ ...INITIAL_TRANSACTIONS[0], categoryId: 'toString' }] })],
  ['a habit on an eighth weekday', () => readPlannerDocument({ ...planner, habits: [{ ...habit, weekdays: [7] }] })],
  ['a planner without plans', () => readPlannerDocument({ ...planner, plans: null })],
  ['a list instead of a document', () => readPlannerDocument([])],
])('refuses %s instead of opening an empty account', (_name, read) => {
  expect(read).toThrow('Unsupported stored document');
});
