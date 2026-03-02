const DEFAULT_THREAD_LIST_SERVER_CACHE_TTL_MS = 30_000;

type ThreadListServerCacheEntry<T> = {
  threads: T[];
  cachedAtMs: number;
};

export type ThreadListServerCacheOptions = {
  ttlMs?: number;
  nowMs?: () => number;
};

export type ThreadListServerCache<T> = {
  get: () => T[] | null;
  set: (threads: T[]) => void;
  clear: () => void;
};

function normalizeTtlMs(ttlMs: number | undefined): number {
  if (!Number.isFinite(ttlMs)) return DEFAULT_THREAD_LIST_SERVER_CACHE_TTL_MS;
  return Math.max(0, Math.floor(Number(ttlMs)));
}

function cloneThreads<T>(threads: T[]): T[] {
  return [...threads];
}

export function createThreadListServerCache<T>(options: ThreadListServerCacheOptions = {}): ThreadListServerCache<T> {
  const nowMs = typeof options.nowMs === "function" ? options.nowMs : Date.now;
  const ttlMs = normalizeTtlMs(options.ttlMs);
  let cacheEntry: ThreadListServerCacheEntry<T> | null = null;

  return {
    get() {
      if (!cacheEntry) return null;
      if (ttlMs <= 0) {
        cacheEntry = null;
        return null;
      }
      if (nowMs() - cacheEntry.cachedAtMs > ttlMs) {
        cacheEntry = null;
        return null;
      }
      return cloneThreads(cacheEntry.threads);
    },
    set(threads) {
      cacheEntry = {
        threads: cloneThreads(threads),
        cachedAtMs: nowMs(),
      };
    },
    clear() {
      cacheEntry = null;
    },
  };
}
