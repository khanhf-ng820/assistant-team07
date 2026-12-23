import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { isApiError } from '../api/errors';
import { useAuth } from '../auth/AuthContext';
import type { LocalLedgerSnapshot } from '../context/LedgerContext';
import { withFixedItems } from '../planner/fixedItems';
import type { PlannerData } from '../planner/types';
import type { StudentProfileData } from '../profile/studentProfile';
import type { DayCloseState } from '../savings/dayClose';
import { todayInVietnam } from '../savings/goal';
import { deviceJsonStore, type JsonStore } from '../storage/jsonStore';
import { createSerialQueue } from '../storage/serialQueue';
import {
  type AssistantBubbleSettings,
  DEFAULT_ASSISTANT_BUBBLE,
  EMPTY_DAY_CLOSE,
  readLedgerDocument,
  readPlannerDocument,
  readSessionDocument,
  type SessionDocument,
} from './documents';

export interface SessionContextValue {
  readonly scope: string;
  readonly profile: StudentProfileData | null;
  readonly needsSetup: boolean;
  readonly dailySpendTargetVnd: number | null;
  readonly dayLimits: Readonly<Record<string, number>>;
  readonly assistantBubble: AssistantBubbleSettings;
  readonly dayClose: DayCloseState;
  readonly initialLedger: LocalLedgerSnapshot | null;
  readonly initialPlanner: PlannerData;
  /** The latest failed save. A new failure gets a new id, so a dismissed message can come back. */
  readonly storageError: { readonly id: number; readonly message: string } | null;
  /** `autoSave` is the student's answer on the setup page; without it the app asks later. */
  readonly completeSetup: (profile: StudentProfileData, autoSave?: boolean) => Promise<void>;
  readonly saveProfile: (profile: StudentProfileData) => Promise<void>;
  readonly setDailySpendTarget: (amountVnd: number | null) => Promise<void>;
  /** Sets the limit of one day only; null goes back to the usual limit. */
  readonly setDayLimit: (date: string, amountVnd: number | null) => Promise<void>;
  readonly setAssistantBubble: (change: Partial<AssistantBubbleSettings>) => Promise<void>;
  readonly updateDayClose: (change: (current: DayCloseState) => DayCloseState) => Promise<void>;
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

const NO_DAY_LIMITS: Readonly<Record<string, number>> = {};
/** Past days keep their own limit in the calendar for about two months. */
const MAX_DAY_LIMITS = 62;

const READ_ERROR = 'Không đọc được dữ liệu đã lưu trên máy. Dữ liệu cũ vẫn được giữ nguyên.';
const WRITE_ERROR = 'Chưa lưu được thay đổi mới nhất trên máy. Vui lòng thử lại.';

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
  /** Latest saved session with its owner, so a late change never reaches another account. */
  const sessionRef = useRef<{ readonly scope: string; readonly session: SessionDocument } | null>(null);
  const [enqueue] = useState(createSerialQueue);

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
        const savedLedger = readLedgerDocument(ledger);
        const next: LoadedDocuments = {
          scope,
          session: readSessionDocument(session),
          ledger: savedLedger,
          planner: withFixedItems(readPlannerDocument(planner), savedLedger, todayInVietnam()),
        };
        sessionRef.current = { scope, session: next.session };
        setLoaded(next);
        setFailedSaves({});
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

  // One change at a time, so two quick changes never overwrite each other. Each is committed to
  // storage first, so what the student sees is what a restart will show.
  const updateSession = useCallback(
    async (
      patch: Partial<SessionDocument> | ((latest: SessionDocument) => Partial<SessionDocument>),
      options: { readonly publish?: boolean } = {}
    ): Promise<void> => {
      await enqueue(async () => {
        const latest = sessionRef.current;
        if (latest?.scope !== scope) throw new Error(WRITE_ERROR);
        const next = { ...latest.session, ...(typeof patch === 'function' ? patch(latest.session) : patch) };
        try {
          await store.write(`session-${scope}`, next);
        } catch (error) {
          throw isApiError(error) ? new Error(WRITE_ERROR, { cause: error }) : error;
        }
        if (sessionRef.current?.scope === scope) sessionRef.current = { scope, session: next };
        if (options.publish === false) return;
        setLoaded((previous) => (previous?.scope === scope ? { ...previous, session: next } : previous));
      });
    },
    [enqueue, scope, store]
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
  const signOut = useCallback(async () => {
    if (isDeviceAccount) return updateSession({ signedIn: false });
    // Remembered before leaving, so the next sign-in opens the setup page. A full disk must not
    // keep the student signed in, and the page must not flash before the sign-in screen.
    await updateSession({ signedIn: false }, { publish: false }).catch(() => {});
    try {
      await signOutOfServer();
    } catch (error) {
      if (isApiError(error) && error.code === 'STORAGE_CLEAR_FAILED') {
        // Still signed in, so this was not a sign-out.
        await updateSession({ signedIn: true }).catch(() => {});
      }
      throw error;
    }
  }, [isDeviceAccount, signOutOfServer, updateSession]);
  const value = useMemo<SessionContextValue | null>(() => {
    if (!current) return null;
    const { session } = current;
    return {
      scope,
      profile: session.profile,
      needsSetup: session.profile === null || !session.signedIn,
      dailySpendTargetVnd: session.dailySpendTargetVnd,
      dayLimits: session.dayLimits ?? NO_DAY_LIMITS,
      assistantBubble: session.assistantBubble ?? DEFAULT_ASSISTANT_BUBBLE,
      dayClose: session.dayClose ?? EMPTY_DAY_CLOSE,
      initialLedger: current.ledger,
      initialPlanner: current.planner,
      storageError: lastFailure > 0 ? { id: lastFailure, message: WRITE_ERROR } : null,
      completeSetup: (profile, autoSave) =>
        updateSession((latest) => ({
          profile, signedIn: true,
          ...(autoSave === undefined ? {} : { dayClose: { ...(latest.dayClose ?? EMPTY_DAY_CLOSE), autoSave } }),
        })),
      saveProfile: (profile) => updateSession({ profile }),
      setDailySpendTarget: (dailySpendTargetVnd) => updateSession({ dailySpendTargetVnd }),
      setDayLimit: (date, amountVnd) =>
        updateSession((latest) => {
          const { [date]: _previous, ...others } = latest.dayLimits ?? {};
          const next = amountVnd === null ? others : { ...others, [date]: amountVnd };
          return { dayLimits: Object.fromEntries(Object.entries(next).sort().slice(-MAX_DAY_LIMITS)) };
        }),
      setAssistantBubble: (change) =>
        updateSession((latest) => ({
          assistantBubble: { ...(latest.assistantBubble ?? DEFAULT_ASSISTANT_BUBBLE), ...change },
        })),
      updateDayClose: (change) =>
        updateSession((latest) => ({ dayClose: change(latest.dayClose ?? EMPTY_DAY_CLOSE) })),
      signOut: () => signOut(),
      saveLedger,
      savePlanner,
    };
  }, [current, lastFailure, saveLedger, savePlanner, scope, signOut, updateSession]);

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
