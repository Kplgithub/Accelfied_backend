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
    const redis = new Redis(url, { maxRetriesPerRequest: 2, enableOfflineQueue: false, lazyConnect: false });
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
