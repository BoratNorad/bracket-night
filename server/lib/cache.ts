// TTL cache: in-memory LRU, write-through to Redis (Render Key Value) when REDIS_URL is set.
// ttlMs = 0 means "never expires" (used for permanent ID mappings).
import { Redis } from 'ioredis';
import { log } from './log.js';

interface Entry {
  v: unknown;
  exp: number; // 0 = never
}

export class Cache {
  private mem = new Map<string, Entry>();
  private redis: Redis | null = null;
  private redisOk = false;
  private inflight = new Map<string, Promise<unknown>>();

  constructor(
    redisUrl?: string,
    private maxEntries = 5000,
    private prefix = 'bn:',
  ) {
    if (redisUrl) {
      this.redis = new Redis(redisUrl, { maxRetriesPerRequest: 1, enableOfflineQueue: false, lazyConnect: false });
      this.redis.on('ready', () => {
        this.redisOk = true;
        log.info('redis connected');
      });
      this.redis.on('error', (e) => {
        if (this.redisOk) log.warn('redis error', { msg: e.message });
        this.redisOk = false;
      });
    }
  }

  status(): 'ok' | 'down' | 'disabled' {
    if (!this.redis) return 'disabled';
    return this.redisOk ? 'ok' : 'down';
  }

  async get<T>(key: string): Promise<T | undefined> {
    const e = this.mem.get(key);
    if (e) {
      if (e.exp && e.exp < Date.now()) this.mem.delete(key);
      else {
        this.mem.delete(key);
        this.mem.set(key, e); // LRU bump
        return e.v as T;
      }
    }
    if (this.redis && this.redisOk) {
      try {
        const raw = await this.redis.get(this.prefix + key);
        if (raw != null) {
          const parsed = JSON.parse(raw) as Entry;
          if (!parsed.exp || parsed.exp > Date.now()) {
            this.memSet(key, parsed);
            return parsed.v as T;
          }
        }
      } catch (err) {
        log.warn('redis get failed', { key, msg: (err as Error).message });
      }
    }
    return undefined;
  }

  async set(key: string, v: unknown, ttlMs: number): Promise<void> {
    const entry: Entry = { v, exp: ttlMs ? Date.now() + ttlMs : 0 };
    this.memSet(key, entry);
    if (this.redis && this.redisOk) {
      try {
        const payload = JSON.stringify(entry);
        if (ttlMs) await this.redis.set(this.prefix + key, payload, 'PX', ttlMs);
        else await this.redis.set(this.prefix + key, payload);
      } catch (err) {
        log.warn('redis set failed', { key, msg: (err as Error).message });
      }
    }
  }

  async del(key: string): Promise<void> {
    this.mem.delete(key);
    if (this.redis && this.redisOk) await this.redis.del(this.prefix + key).catch(() => undefined);
  }

  /** get-or-compute with in-flight de-duplication. */
  async wrap<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
    const hit = await this.get<T>(key);
    if (hit !== undefined) return hit;
    const existing = this.inflight.get(key);
    if (existing) return existing as Promise<T>;
    const p = (async () => {
      try {
        const v = await fn();
        await this.set(key, v, ttlMs);
        return v;
      } finally {
        this.inflight.delete(key);
      }
    })();
    this.inflight.set(key, p);
    return p;
  }

  private memSet(key: string, e: Entry) {
    this.mem.delete(key);
    this.mem.set(key, e);
    while (this.mem.size > this.maxEntries) {
      const oldest = this.mem.keys().next().value as string;
      this.mem.delete(oldest);
    }
  }
}
