import { type SessionContextValue, useOptionalSession } from '../../src/session/SessionContext';

export function useSession(): SessionContextValue {
  const session = useOptionalSession();
  if (!session) throw new Error('useSession must be used within a SessionProvider');
  return session;
}
