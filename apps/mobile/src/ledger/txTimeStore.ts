import * as SecureStore from 'expo-secure-store';

const TX_TIME_OVERRIDES_KEY = 'carenta.ledger.txTimeOverrides.v1';
const MAX_STORED_TX_TIMES = 500;

let memoryCache: Record<string, string> = {};
let loaded = false;

function isValidTimeMap(raw: unknown): raw is Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return false;
  }
  return Object.entries(raw).every(
    ([key, val]) => typeof key === 'string' && key.length > 0 && typeof val === 'string'
  );
}

async function persistMap(map: Record<string, string>): Promise<void> {
  try {
    await SecureStore.setItemAsync(TX_TIME_OVERRIDES_KEY, JSON.stringify(map));
  } catch {
    // Ignore SecureStore unavailability in web or test runtimes
  }
}

export async function loadTxTimeOverrides(): Promise<Record<string, string>> {
  if (loaded) {
    return { ...memoryCache };
  }
  try {
    const raw = await SecureStore.getItemAsync(TX_TIME_OVERRIDES_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (isValidTimeMap(parsed)) {
        memoryCache = { ...parsed, ...memoryCache };
      }
    }
  } catch {
    // Ignore SecureStore unavailability or malformed entries
  }
  loaded = true;
  return { ...memoryCache };
}

export function getCachedTxTimeOverride(txId: string): string | undefined {
  return Object.hasOwn(memoryCache, txId) ? memoryCache[txId] : undefined;
}

export function setTxTimeOverride(txId: string, time: string): void {
  if (!txId || !time) return;
  const next = { ...memoryCache, [txId]: time };
  const keys = Object.keys(next);
  if (keys.length > MAX_STORED_TX_TIMES) {
    for (const staleKey of keys.slice(0, keys.length - MAX_STORED_TX_TIMES)) {
      delete next[staleKey];
    }
  }
  memoryCache = next;
  void persistMap(next);
}

export function removeTxTimeOverride(txId: string): void {
  if (!Object.hasOwn(memoryCache, txId)) {
    return;
  }
  const next = { ...memoryCache };
  delete next[txId];
  memoryCache = next;
  void persistMap(next);
}

export function clearTxTimeOverridesForTest(): void {
  memoryCache = {};
  loaded = false;
}
