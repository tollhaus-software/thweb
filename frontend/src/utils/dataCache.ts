type CacheEntry<T = any> = {
  data?: T;
  timestamp?: number;
  promise?: Promise<T>;
  seq?: number;
};

const cache = new Map<string, CacheEntry>();
const listeners = new Set<() => void>();
let currentScopeKey = '';
let globalSeq = 0;

function notifyListeners() {
  listeners.forEach((l) => l());
}

/**
 * Ensures the cache is scoped to the current user/simulation/token so switching users or simulations
 * automatically starts with a clean cache.
 */
export function setDataCacheScope(scopeKey: string) {
  if (currentScopeKey !== scopeKey) {
    currentScopeKey = scopeKey;
    cache.clear();
    notifyListeners();
  }
}

export function clearDataCache(keyPrefix?: string) {
  if (!keyPrefix) {
    cache.clear();
  } else {
    for (const k of Array.from(cache.keys())) {
      if (k === keyPrefix || k.startsWith(keyPrefix)) {
        cache.delete(k);
      }
    }
  }
  notifyListeners();
}

export function getCachedData<T>(key: string): T | undefined {
  return cache.get(key)?.data as T | undefined;
}

export function hasCachedData(key: string): boolean {
  const entry = cache.get(key);
  return entry !== undefined && entry.data !== undefined;
}

export function setCachedData<T>(key: string, data: T): void {
  const existing = cache.get(key);
  cache.set(key, {
    ...existing,
    data,
    timestamp: Date.now(),
  });
  notifyListeners();
}

export function subscribeDataCache(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Fetches data with in-flight deduplication and Stale-While-Revalidate cache storage.
 */
export async function fetchWithSWR<T>(
  key: string,
  fetcher: () => Promise<T>,
  options?: {
    forceRefresh?: boolean;
    staleTimeMs?: number;
  }
): Promise<T> {
  const entry = cache.get(key);
  const now = Date.now();
  const staleTime = options?.staleTimeMs ?? 0;

  if (!options?.forceRefresh && entry?.data !== undefined && staleTime > 0 && entry.timestamp) {
    if (now - entry.timestamp < staleTime) {
      return entry.data as T;
    }
  }

  if (!options?.forceRefresh && entry?.promise) {
    return entry.promise as Promise<T>;
  }

  const reqSeq = ++globalSeq;
  const promise = fetcher()
    .then((data) => {
      const cur = cache.get(key);
      // Only overwrite cached data if a newer request hasn't already superseded this one
      if (data !== undefined && (!cur?.seq || reqSeq >= cur.seq)) {
        cache.set(key, {
          data,
          timestamp: Date.now(),
          seq: reqSeq,
        });
        notifyListeners();
      } else if (cur && cur.promise === promise) {
        delete cur.promise;
      }
      return (cache.get(key)?.data ?? data) as T;
    })
    .catch((err) => {
      const cur = cache.get(key);
      if (cur && cur.promise === promise) {
        delete cur.promise;
      }
      throw err;
    });

  cache.set(key, {
    ...entry,
    promise,
    seq: reqSeq,
  });

  return promise;
}
