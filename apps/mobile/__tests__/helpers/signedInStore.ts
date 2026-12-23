import { DEFAULT_STUDENT_PROFILE } from '../../src/profile/studentProfile';
import type { JsonStore } from '../../src/storage/jsonStore';

/** In-memory store holding a completed setup, so RootLayout tests open on the app itself. */
export function createSignedInStore(documents: Record<string, unknown> = {}): JsonStore {
  const saved = new Map<string, unknown>(Object.entries(documents));
  return {
    read: async (name) =>
      saved.get(name) ??
      (name.startsWith('session-')
        ? { version: 1, profile: DEFAULT_STUDENT_PROFILE, signedIn: true, dailySpendTargetVnd: null }
        : null),
    write: async (name, value) => {
      saved.set(name, value);
    },
  };
}
