import { getRedisClient } from './redis';

/**
 * Small key/value contract used by everything that needs shared state:
 * OAuth state, refresh sessions, caches, rate limits and presence.
 *
 * Two implementations: Redis (shared across instances) and an in-process map
 * (single instance only, used in tests and local dev). Callers never branch on
 * which one they got, so the same code paths are exercised in tests.
 */
export interface KeyValueStore {
  readonly kind: 'redis' | 'memory';
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds?: number): Promise<void>;
  setIfAbsent(key: string, value: string, ttlSeconds: number): Promise<boolean>;
  take(key: string): Promise<string | null>;
  del(...keys: string[]): Promise<void>;
  increment(key: string, ttlSeconds: number): Promise<number>;
  addToSet(key: string, member: string, ttlSeconds?: number): Promise<void>;
  removeFromSet(key: string, member: string): Promise<void>;
  setMembers(key: string): Promise<string[]>;
  deleteByPattern(pattern: string): Promise<number>;
  healthy(): Promise<boolean>;
}

const TAKE_SCRIPT = `
local value = redis.call('GET', KEYS[1])
if value then
  redis.call('DEL', KEYS[1])
end
return value
`;

const INCREMENT_WITH_TTL_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
end
return count
`;

class RedisKeyValueStore implements KeyValueStore {
  readonly kind = 'redis' as const;

  async get(key: string): Promise<string | null> {
    const client = getRedisClient();
    if (!client) return null;
    return client.get(key);
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    const client = getRedisClient();
    if (!client) return;
    if (ttlSeconds && ttlSeconds > 0) {
      await client.set(key, value, 'EX', ttlSeconds);
      return;
    }
    await client.set(key, value);
  }

  async setIfAbsent(key: string, value: string, ttlSeconds: number): Promise<boolean> {
    const client = getRedisClient();
    if (!client) return false;
    const result = await client.set(key, value, 'EX', ttlSeconds, 'NX');
    return result === 'OK';
  }

  /** Atomic read-and-delete: the primitive behind single-use tokens and locks. */
  async take(key: string): Promise<string | null> {
    const client = getRedisClient();
    if (!client) return null;
    const result = (await client.eval(TAKE_SCRIPT, 1, key)) as string | null;
    return result ?? null;
  }

  async del(...keys: string[]): Promise<void> {
    const client = getRedisClient();
    if (!client || keys.length === 0) return;
    await client.del(...keys);
  }

  async increment(key: string, ttlSeconds: number): Promise<number> {
    const client = getRedisClient();
    if (!client) return 0;
    const result = (await client.eval(INCREMENT_WITH_TTL_SCRIPT, 1, key, String(ttlSeconds))) as number;
    return Number(result);
  }

  async addToSet(key: string, member: string, ttlSeconds?: number): Promise<void> {
    const client = getRedisClient();
    if (!client) return;
    await client.sadd(key, member);
    if (ttlSeconds && ttlSeconds > 0) {
      await client.expire(key, ttlSeconds);
    }
  }

  async removeFromSet(key: string, member: string): Promise<void> {
    const client = getRedisClient();
    if (!client) return;
    await client.srem(key, member);
  }

  async setMembers(key: string): Promise<string[]> {
    const client = getRedisClient();
    if (!client) return [];
    return client.smembers(key);
  }

  async deleteByPattern(pattern: string): Promise<number> {
    const client = getRedisClient();
    if (!client) return 0;

    let deleted = 0;
    let cursor = '0';
    do {
      const [nextCursor, keys] = await client.scan(cursor, 'MATCH', pattern, 'COUNT', 200);
      cursor = nextCursor;
      if (keys.length > 0) {
        await client.del(...keys);
        deleted += keys.length;
      }
    } while (cursor !== '0');

    return deleted;
  }

  async healthy(): Promise<boolean> {
    const client = getRedisClient();
    if (!client) return false;
    try {
      const reply = await client.ping();
      return reply === 'PONG';
    } catch {
      return false;
    }
  }
}

type MemoryEntry = { value: string; expiresAt: number | null };

function isExpired(entry: MemoryEntry, now: number): boolean {
  return entry.expiresAt !== null && entry.expiresAt <= now;
}

export class InMemoryKeyValueStore implements KeyValueStore {
  readonly kind = 'memory' as const;

  private readonly entries = new Map<string, MemoryEntry>();
  private readonly sets = new Map<string, Set<string>>();

  constructor(private readonly now: () => number = Date.now) {}

  private liveEntry(key: string): MemoryEntry | null {
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (isExpired(entry, this.now())) {
      this.entries.delete(key);
      return null;
    }
    return entry;
  }

  async get(key: string): Promise<string | null> {
    return this.liveEntry(key)?.value ?? null;
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    this.entries.set(key, {
      value,
      expiresAt: ttlSeconds && ttlSeconds > 0 ? this.now() + ttlSeconds * 1000 : null,
    });
  }

  async setIfAbsent(key: string, value: string, ttlSeconds: number): Promise<boolean> {
    if (this.liveEntry(key)) return false;
    await this.set(key, value, ttlSeconds);
    return true;
  }

  async take(key: string): Promise<string | null> {
    const entry = this.liveEntry(key);
    if (!entry) return null;
    this.entries.delete(key);
    return entry.value;
  }

  async del(...keys: string[]): Promise<void> {
    for (const key of keys) {
      this.entries.delete(key);
      this.sets.delete(key);
    }
  }

  async increment(key: string, ttlSeconds: number): Promise<number> {
    const entry = this.liveEntry(key);
    const next = Number(entry?.value ?? '0') + 1;
    this.entries.set(key, {
      value: String(next),
      expiresAt: entry?.expiresAt ?? this.now() + ttlSeconds * 1000,
    });
    return next;
  }

  async addToSet(key: string, member: string, ttlSeconds?: number): Promise<void> {
    const existing = this.sets.get(key) ?? new Set<string>();
    existing.add(member);
    this.sets.set(key, existing);
    if (ttlSeconds && ttlSeconds > 0) {
      await this.set(key, '1', ttlSeconds);
    }
  }

  async removeFromSet(key: string, member: string): Promise<void> {
    const existing = this.sets.get(key);
    if (!existing) return;
    existing.delete(member);
    if (existing.size === 0) {
      this.sets.delete(key);
    }
  }

  async setMembers(key: string): Promise<string[]> {
    if (this.liveEntry(key) === null && this.sets.has(key)) {
      // Set membership is independent of the TTL marker entry in this implementation.
      return [...(this.sets.get(key) ?? [])];
    }
    return [...(this.sets.get(key) ?? [])];
  }

  async deleteByPattern(pattern: string): Promise<number> {
    const regex = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
    let deleted = 0;
    for (const key of [...this.entries.keys()]) {
      if (regex.test(key)) {
        this.entries.delete(key);
        deleted += 1;
      }
    }
    return deleted;
  }

  async healthy(): Promise<boolean> {
    return true;
  }
}

let store: KeyValueStore | null = null;

export function getKeyValueStore(): KeyValueStore {
  if (!store) {
    const redis = getRedisClient();
    store = redis ? new RedisKeyValueStore() : new InMemoryKeyValueStore();
  }
  return store;
}

/** Test seam: swap the store without touching module consumers. */
export function setKeyValueStore(next: KeyValueStore | null): void {
  store = next;
}

export async function describeKeyValueStore(): Promise<{
  backend: 'redis' | 'memory';
  healthy: boolean;
}> {
  const active = getKeyValueStore();
  return { backend: active.kind, healthy: await active.healthy() };
}
