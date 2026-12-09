import * as SecureStore from 'expo-secure-store';

const TX_TIME_OVERRIDES_KEY = 'carenta.ledger.txTimeOverrides.v1';
const MAX_STORED_TX_TIMES = 500;

let memoryCache: Record<string, string> = {};
let storageHydrated = false;
const pendingUpdates = new Map<string, string | null>();
let writeChain: Promise<void> = Promise.resolve();
let storeEpoch = 0;

function isValidTimeMap(raw: unknown): raw is Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return false;
  }
  return Object.entries(raw).every(
    ([key, val]) => typeof key === 'string' && key.length > 0 && typeof val === 'string'
  );
}

function clampTimeMap(map: Record<string, string>): Record<string, string> {
  const next = { ...map };
  const keys = Object.keys(next);
  if (keys.length > MAX_STORED_TX_TIMES) {
    for (const staleKey of keys.slice(0, keys.length - MAX_STORED_TX_TIMES)) {
      delete next[staleKey];
    }
  }
  return next;
}

function applyPendingUpdates(base: Record<string, string>): Record<string, string> {
  const merged = { ...base };
  for (const [id, time] of pendingUpdates.entries()) {
    if (time === null) {
      delete merged[id];
    } else {
      merged[id] = time;
    }
  }
  return clampTimeMap(merged);
}

async function readStoredTimeMap(): Promise<
  { ok: true; data: Record<string, string> } | { ok: false }
> {
  try {
    const raw = await SecureStore.getItemAsync(TX_TIME_OVERRIDES_KEY);
    if (!raw) {
      return { ok: true, data: {} };
    }
    try {
      const parsed: unknown = JSON.parse(raw);
      return { ok: true, data: isValidTimeMap(parsed) ? parsed : {} };
    } catch {
      return { ok: true, data: {} };
    }
  } catch {
    return { ok: false };
  }
}

async function hydrateFromStorageLocked(expectedEpoch: number): Promise<boolean> {
  if (storageHydrated) {
    return true;
  }
  const readResult = await readStoredTimeMap();
  if (expectedEpoch !== storeEpoch) {
    return false;
  }
  if (!readResult.ok) {
    return false;
  }
  memoryCache = applyPendingUpdates({ ...readResult.data, ...memoryCache });
  storageHydrated = true;
  return true;
}

function enqueueSerialized(task: (expectedEpoch: number) => Promise<void>): void {
  const expectedEpoch = storeEpoch;
  writeChain = writeChain.then(
    () => task(expectedEpoch),
    () => task(expectedEpoch)
  );
}

async function persistMergedLocked(expectedEpoch: number): Promise<void> {
  if (!storageHydrated || expectedEpoch !== storeEpoch) {
    return;
  }
  const snapshot = applyPendingUpdates(memoryCache);
  memoryCache = snapshot;
  try {
    await SecureStore.setItemAsync(TX_TIME_OVERRIDES_KEY, JSON.stringify(snapshot));
    if (expectedEpoch !== storeEpoch) {
      return;
    }
    for (const [id, queuedValue] of pendingUpdates.entries()) {
      if (queuedValue === null) {
        if (!Object.hasOwn(snapshot, id)) {
          pendingUpdates.delete(id);
        }
      } else if (snapshot[id] === queuedValue) {
        pendingUpdates.delete(id);
      }
    }
  } catch {
    // Retain pendingUpdates and memoryCache when storage write fails
  }
}

function enqueuePersist(): void {
  enqueueSerialized(async (expectedEpoch) => {
    const ready = await hydrateFromStorageLocked(expectedEpoch);
    if (!ready || expectedEpoch !== storeEpoch) {
      return;
    }
    await persistMergedLocked(expectedEpoch);
  });
}

export async function loadTxTimeOverridesWithStatus(): Promise<{
  ok: boolean;
  overrides: Record<string, string>;
}> {
  const expectedEpoch = storeEpoch;
  let readOk = false;
  const loadTask = writeChain.then(
    async () => {
      if (expectedEpoch !== storeEpoch) {
        return;
      }
      const ready = storageHydrated || (await hydrateFromStorageLocked(expectedEpoch));
      if (ready && expectedEpoch === storeEpoch) {
        readOk = true;
        if (pendingUpdates.size > 0) {
          await persistMergedLocked(expectedEpoch);
        }
      }
    },
    async () => {
      if (expectedEpoch !== storeEpoch) {
        return;
      }
      const ready = storageHydrated || (await hydrateFromStorageLocked(expectedEpoch));
      if (ready && expectedEpoch === storeEpoch) {
        readOk = true;
        if (pendingUpdates.size > 0) {
          await persistMergedLocked(expectedEpoch);
        }
      }
    }
  );
  writeChain = loadTask;
  await loadTask;
  return { ok: readOk, overrides: { ...memoryCache } };
}

export async function loadTxTimeOverrides(): Promise<Record<string, string>> {
  const result = await loadTxTimeOverridesWithStatus();
  return result.overrides;
}

export function getCachedTxTimeOverride(txId: string): string | undefined {
  return Object.hasOwn(memoryCache, txId) ? memoryCache[txId] : undefined;
}

export function setTxTimeOverride(txId: string, time: string): void {
  if (!txId || !time) return;
  pendingUpdates.set(txId, time);
  memoryCache = clampTimeMap({ ...memoryCache, [txId]: time });
  enqueuePersist();
}

export function removeTxTimeOverride(txId: string): void {
  if (!txId) return;
  const hadCached = Object.hasOwn(memoryCache, txId);
  if (!hadCached && storageHydrated) {
    return;
  }
  pendingUpdates.set(txId, null);
  if (hadCached) {
    const next = { ...memoryCache };
    delete next[txId];
    memoryCache = next;
  }
  enqueuePersist();
}

export async function flushTxTimeStoreForTest(): Promise<void> {
  await writeChain;
}

export function clearTxTimeOverridesForTest(): void {
  storeEpoch += 1;
  memoryCache = {};
  storageHydrated = false;
  pendingUpdates.clear();
  writeChain = Promise.resolve();
}
