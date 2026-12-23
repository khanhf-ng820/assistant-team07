import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { isApiError } from '../api/errors';
import { useAuth } from '../auth/AuthContext';
import type { LocalLedgerSnapshot } from '../context/LedgerContext';
import { EMPTY_PLANNER_DATA, type PlannerData } from '../planner/types';
import type { StudentProfileData } from '../profile/studentProfile';
import { deviceJsonStore, type JsonStore } from '../storage/jsonStore';

interface SessionDocument {
  readonly version: 1;
  readonly profile: StudentProfileData | null;
  /** Only used without Supabase, where this device is the account. */
  readonly signedIn: boolean;
  readonly dailySpendTargetVnd: number | null;
}

const EMPTY_SESSION: SessionDocument = {
  version: 1, profile: null, signedIn: false, dailySpendTargetVnd: null,
};

export interface SessionContextValue {
  readonly scope: string;
  readonly profile: StudentProfileData | null;
  readonly needsSetup: boolean;
  readonly dailySpendTargetVnd: number | null;
  readonly initialLedger: LocalLedgerSnapshot | null;
  readonly initialPlanner: PlannerData;
  /** The latest failed save. A new failure gets a new id, so a dismissed message can come back. */
  readonly storageError: { readonly id: number; readonly message: string } | null;
  readonly completeSetup: (profile: StudentProfileData) => Promise<void>;
  readonly saveProfile: (profile: StudentProfileData) => Promise<void>;
  readonly setDailySpendTarget: (amountVnd: number | null) => Promise<void>;
  readonly signOut: () => Promise<void>;
  readonly saveLedger: (snapshot: LocalLedgerSnapshot) => void;
  readonly savePlanner: (data: PlannerData) => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export type SessionLoadState =
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly message: string; readonly retry: () => void };

interface LoadedDocuments {
  readonly scope: string;
  readonly session: SessionDocument;
  readonly ledger: LocalLedgerSnapshot | null;
  readonly planner: PlannerData;
}

const READ_ERROR = 'Không đọc được dữ liệu đã lưu trên máy. Dữ liệu cũ vẫn được giữ nguyên.';
const WRITE_ERROR = 'Chưa lưu được thay đổi mới nhất trên máy. Vui lòng thử lại.';

/** Unknown versions are an error, not an empty account: treating them as empty would overwrite them. */
function readVersioned<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'object' && (value as { version?: unknown }).version === 1) return value as T;
  throw new Error('Unsupported stored document');
}

export function SessionProvider({
  children,
  fallback,
  store = deviceJsonStore,
}: {
  children: React.ReactNode;
  fallback: (state: SessionLoadState) => React.ReactNode;
  store?: JsonStore;
}) {
  const auth = useAuth();
  const isDeviceAccount = auth.status === 'local_dev';
  const scope = isDeviceAccount ? 'local' : (auth.student?.id ?? 'unknown');
  const [loaded, setLoaded] = useState<LoadedDocuments | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [failedSaves, setFailedSaves] = useState<Readonly<Record<string, number>>>({});
  const failureCount = useRef(0);
  const sessionRef = useRef<SessionDocument>(EMPTY_SESSION);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const [session, ledger, planner] = await Promise.all([
          store.read(`session-${scope}`),
          store.read(`ledger-${scope}`),
          store.read(`planner-${scope}`),
        ]);
        if (cancelled) return;
        const next: LoadedDocuments = {
          scope,
          session: readVersioned(session, EMPTY_SESSION),
          ledger: readVersioned<LocalLedgerSnapshot | null>(ledger, null),
          planner: readVersioned(planner, EMPTY_PLANNER_DATA),
        };
        sessionRef.current = next.session;
        setLoaded(next);
        setFailed(false);
      } catch {
        if (!cancelled) setFailed(true);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [attempt, scope, store]);

  const current = loaded?.scope === scope ? loaded : null;

  // Commit to storage first, so what the student sees is what a restart will show.
  const updateSession = useCallback(
    async (patch: Partial<SessionDocument>) => {
      const next = { ...sessionRef.current, ...patch };
      try {
        await store.write(`session-${scope}`, next);
      } catch (error) {
        throw isApiError(error) ? new Error(WRITE_ERROR, { cause: error }) : error;
      }
      sessionRef.current = next;
      setLoaded((previous) => (previous?.scope === scope ? { ...previous, session: next } : previous));
    },
    [scope, store]
  );

  const save = useCallback(
    async (name: string, value: unknown) => {
      try {
        await store.write(`${name}-${scope}`, value);
        setFailedSaves((previous) => {
          if (!(name in previous)) return previous;
          const { [name]: _saved, ...rest } = previous;
          return rest;
        });
      } catch (error) {
        failureCount.current += 1;
        const id = failureCount.current;
        setFailedSaves((previous) => ({ ...previous, [name]: id }));
        throw error;
      }
    },
    [scope, store]
  );

  // Stable across failed saves: a new function here would make the planner retry in a loop.
  const saveLedger = useCallback(
    (snapshot: LocalLedgerSnapshot) => {
      void save('ledger', snapshot).catch(() => {});
    },
    [save]
  );
  const savePlanner = useCallback(
    async (data: PlannerData) => {
      await save('planner', data);
      // The planner remounts after a sign-out, so it must reopen with the latest saved copy.
      setLoaded((previous) => (previous?.scope === scope ? { ...previous, planner: data } : previous));
    },
    [save, scope]
  );

  // Saving one document does not clear the warning about another that is still unsaved.
  const lastFailure = Math.max(0, ...Object.values(failedSaves));
  const { signOut: signOutOfServer } = auth;
  const value = useMemo<SessionContextValue | null>(() => {
    if (!current) return null;
    const { session } = current;
    return {
      scope,
      profile: session.profile,
      needsSetup: session.profile === null || (isDeviceAccount && !session.signedIn),
      dailySpendTargetVnd: session.dailySpendTargetVnd,
      initialLedger: current.ledger,
      initialPlanner: current.planner,
      storageError: lastFailure > 0 ? { id: lastFailure, message: WRITE_ERROR } : null,
      completeSetup: (profile) => updateSession({ profile, signedIn: true }),
      saveProfile: (profile) => updateSession({ profile }),
      setDailySpendTarget: (dailySpendTargetVnd) => updateSession({ dailySpendTargetVnd }),
      signOut: () => (isDeviceAccount ? updateSession({ signedIn: false }) : signOutOfServer()),
      saveLedger,
      savePlanner,
    };
  }, [current, isDeviceAccount, lastFailure, saveLedger, savePlanner, scope, signOutOfServer, updateSession]);

  if (!value) {
    return fallback(
      failed
        ? {
            status: 'error',
            message: READ_ERROR,
            retry: () => {
              setFailed(false);
              setAttempt((count) => count + 1);
            },
          }
        : { status: 'loading' }
    );
  }
  return (
    // A different account starts from its own documents, never from the previous one's state.
    <SessionContext.Provider key={scope} value={value}>
      {children}
    </SessionContext.Provider>
  );
}

export function useOptionalSession(): SessionContextValue | null {
  return useContext(SessionContext);
}

/** The name people are greeted with: Vietnamese given names come last. */
export function givenName(fullName: string | undefined): string {
  return fullName?.trim().split(/\s+/).pop() || 'bạn';
}
