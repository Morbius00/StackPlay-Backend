/** Small key-value store for rate limits and caching: Upstash Redis, or memory. */
export interface Kv {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  /** Adds `by` to a counter. The expiry is set when the counter is created. */
  incr(key: string, ttlSeconds: number, by?: number): Promise<{ count: number; ttl: number }>;
  del(key: string): Promise<void>;
  close(): Promise<void>;
}

export class MemoryKv implements Kv {
  private items = new Map<string, { value: string; expires: number }>();

  private read(key: string) {
    const item = this.items.get(key);
    if (item && item.expires <= Date.now()) {
      this.items.delete(key);
      return undefined;
    }
    return item;
  }

  private write(key: string, value: string, expires: number) {
    if (this.items.size >= 20_000 && !this.items.has(key)) {
      const now = Date.now();
      for (const [k, v] of this.items) if (v.expires <= now) this.items.delete(k);
      while (this.items.size >= 20_000) this.items.delete(this.items.keys().next().value as string);
    }
    this.items.set(key, { value, expires });
  }

  async get(key: string) {
    return this.read(key)?.value ?? null;
  }
  async set(key: string, value: string, ttlSeconds: number) {
    this.write(key, value, Date.now() + ttlSeconds * 1000);
  }
  async incr(key: string, ttlSeconds: number, by = 1) {
    const item = this.read(key);
    const count = Number(item?.value ?? 0) + by;
    const expires = item?.expires ?? Date.now() + ttlSeconds * 1000;
    this.write(key, String(count), expires);
    return { count, ttl: Math.max(1, Math.ceil((expires - Date.now()) / 1000)) };
  }
  async del(key: string) {
    this.items.delete(key);
  }
  async close() {
    this.items.clear();
  }
}

/** Uses Redis, and falls back to memory if Redis is unreachable so the API stays up. */
export async function openKv(redisUrl: string, warn: (message: string) => void): Promise<Kv> {
  const memory = new MemoryKv();
  if (!redisUrl) return memory;
  const { Redis } = await import('ioredis');
  const redis = new Redis(redisUrl, { maxRetriesPerRequest: 1, enableOfflineQueue: true, connectTimeout: 5000, commandTimeout: 2000 });
  // A lost connection retries many times a second. Say so once a minute, not every time.
  let warned = 0;
  redis.on('error', (e: Error) => {
    if (Date.now() - warned < 60_000) return;
    warned = Date.now();
    warn(`Redis is unavailable, using memory until it returns: ${e.message}`);
  });
  redis.on('ready', () => {
    if (warned) warn('Redis is connected again.');
    warned = 0;
  });

  const safely = async <T>(run: () => Promise<T>, fallback: () => Promise<T>) => {
    try {
      return await run();
    } catch {
      return fallback();
    }
  };

  return {
    get: (k) => safely(() => redis.get(k), () => memory.get(k)),
    set: (k, v, ttl) => safely(async () => void (await redis.set(k, v, 'EX', ttl)), () => memory.set(k, v, ttl)),
    incr: (k, ttl, by = 1) =>
      safely(
        async () => {
          const results = await redis.multi().set(k, 0, 'EX', ttl, 'NX').incrby(k, by).ttl(k).exec();
          if (!results || results.some(([err]) => err)) throw new Error('redis transaction failed');
          return { count: Number(results[1][1]), ttl: Math.max(1, Number(results[2][1])) };
        },
        () => memory.incr(k, ttl, by),
      ),
    del: (k) => safely(async () => void (await redis.del(k)), () => memory.del(k)),
    close: async () => void redis.disconnect(),
  };
}
