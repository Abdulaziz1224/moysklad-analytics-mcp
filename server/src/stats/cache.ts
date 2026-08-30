/**
 * Small TTL cache. Report endpoints are slow and heavily rate-limited, so the
 * dashboard would be unusable hitting them live on every panel switch.
 * In-flight requests are shared so a page loading five panels at once against
 * a cold cache issues one upstream call per distinct key, not five.
 */
interface Entry {
  value: unknown;
  expires: number;
}

export class TtlCache {
  private store = new Map<string, Entry>();
  private inflight = new Map<string, Promise<unknown>>();

  constructor(private readonly defaultTtlMs = 5 * 60_000) {}

  async wrap<T>(key: string, fn: () => Promise<T>, ttlMs = this.defaultTtlMs): Promise<T> {
    const hit = this.store.get(key);
    if (hit && hit.expires > Date.now()) return hit.value as T;

    const pending = this.inflight.get(key);
    if (pending) return pending as Promise<T>;

    const promise = fn()
      .then((value) => {
        this.store.set(key, { value, expires: Date.now() + ttlMs });
        return value;
      })
      .finally(() => {
        this.inflight.delete(key);
      });

    this.inflight.set(key, promise);
    return promise;
  }

  clear(): void {
    this.store.clear();
  }

  get size(): number {
    return this.store.size;
  }
}
