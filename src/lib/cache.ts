import { Redis } from 'ioredis';

/**
 * Read-through cache backed by Redis. When Redis is not configured every call
 * goes straight to the loader, so the API works the same without it.
 *
 * List responses are namespaced by a version counter. Bumping the version
 * invalidates every cached list at once without scanning keys.
 */
export class Cache {
  private constructor(private readonly redis: Redis | null) {}

  static create(url: string | undefined): Cache {
    if (!url) return new Cache(null);
    // Fail fast: when Redis is down or slow, a command is rejected at once (or after 500 ms)
    // and the caller falls back to the database, instead of waiting for connect timeouts.
    const redis = new Redis(url, {
      connectTimeout: 1_000,
      commandTimeout: 500,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      retryStrategy: (times) => Math.min(times * 500, 10_000),
    });
    // Without a listener ioredis logs every failed connect as an unhandled error event.
    let lastLog = 0;
    redis.on('error', (error) => {
      if (Date.now() - lastLog < 60_000) return;
      lastLog = Date.now();
      console.warn(`[cache] Redis unavailable, serving without cache: ${error.message}`);
    });
    return new Cache(redis);
  }

  get client(): Redis | null {
    return this.redis;
  }

  async wrap<T>(key: string, ttlSeconds: number, loader: () => Promise<T>): Promise<T> {
    if (!this.redis) return loader();
    try {
      const hit = await this.redis.get(key);
      if (hit !== null) return JSON.parse(hit) as T;
    } catch {
      // A cache outage must never fail a read.
    }
    const value = await loader();
    this.redis.set(key, JSON.stringify(value), 'EX', ttlSeconds).catch(() => undefined);
    return value;
  }

  async get<T>(key: string): Promise<T | null> {
    if (!this.redis) return null;
    try {
      const hit = await this.redis.get(key);
      return hit === null ? null : (JSON.parse(hit) as T);
    } catch {
      return null;
    }
  }

  async set(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    await this.redis?.set(key, JSON.stringify(value), 'EX', ttlSeconds).catch(() => undefined);
  }

  /** Increments a counter that expires `ttlSeconds` after it was first set. Returns 0 without Redis. */
  async incr(key: string, ttlSeconds: number): Promise<number> {
    if (!this.redis) return 0;
    try {
      const [[, count]] = (await this.redis.multi().incr(key).expire(key, ttlSeconds, 'NX').exec()) as [[unknown, number]];
      return count;
    } catch {
      return 0;
    }
  }

  async version(namespace: string): Promise<string> {
    if (!this.redis) return '0';
    try {
      return (await this.redis.get(`v:${namespace}`)) ?? '0';
    } catch {
      return '0';
    }
  }

  async bump(namespace: string): Promise<void> {
    await this.redis?.incr(`v:${namespace}`).catch(() => undefined);
  }

  async del(...keys: string[]): Promise<void> {
    if (keys.length) await this.redis?.del(...keys).catch(() => undefined);
  }

  async close(): Promise<void> {
    await this.redis?.quit().catch(() => undefined);
  }
}
