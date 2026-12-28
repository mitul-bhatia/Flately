import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeRedis } from './redis';
import { describeKeyValueStore, getKeyValueStore } from './kv';

/**
 * Runs only when a real Redis is reachable (CI service container or a local
 * instance). Everything the app relies on is exercised against the actual
 * commands, including the atomic primitives the Lua scripts implement.
 */
const hasRedis = Boolean(process.env.REDIS_URL);

describe.skipIf(!hasRedis)('Redis-backed key/value store (integration)', () => {
  const prefix = `itest:${Date.now()}`;

  beforeAll(async () => {
    const health = await describeKeyValueStore();
    expect(health.backend).toBe('redis');
    expect(health.healthy).toBe(true);
  });

  afterAll(async () => {
    await getKeyValueStore().deleteByPattern(`${prefix}:*`);
    await closeRedis();
  });

  it('stores and reads a value', async () => {
    const store = getKeyValueStore();
    await store.set(`${prefix}:plain`, 'value-1');
    expect(await store.get(`${prefix}:plain`)).toBe('value-1');
  });

  it('expires a value after its TTL', async () => {
    const store = getKeyValueStore();
    await store.set(`${prefix}:ttl`, 'short', 1);
    expect(await store.get(`${prefix}:ttl`)).toBe('short');
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(await store.get(`${prefix}:ttl`)).toBeNull();
  });

  it('takes a value exactly once across callers', async () => {
    const store = getKeyValueStore();
    await store.set(`${prefix}:once`, 'token', 30);

    const results = await Promise.all([
      store.take(`${prefix}:once`),
      store.take(`${prefix}:once`),
      store.take(`${prefix}:once`),
    ]);

    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await store.get(`${prefix}:once`)).toBeNull();
  });

  it('only lets one caller claim a lock', async () => {
    const store = getKeyValueStore();
    const claims = await Promise.all([
      store.setIfAbsent(`${prefix}:lock`, 'a', 10),
      store.setIfAbsent(`${prefix}:lock`, 'b', 10),
      store.setIfAbsent(`${prefix}:lock`, 'c', 10),
    ]);

    expect(claims.filter(Boolean)).toHaveLength(1);
  });

  it('increments a counter and sets its expiry on first use', async () => {
    const store = getKeyValueStore();
    expect(await store.increment(`${prefix}:counter`, 60)).toBe(1);
    expect(await store.increment(`${prefix}:counter`, 60)).toBe(2);
    expect(await store.increment(`${prefix}:counter`, 60)).toBe(3);
  });

  it('tracks presence set membership', async () => {
    const store = getKeyValueStore();
    await store.addToSet(`${prefix}:sockets`, 'socket-a', 30);
    await store.addToSet(`${prefix}:sockets`, 'socket-b', 30);

    expect((await store.setMembers(`${prefix}:sockets`)).sort()).toEqual(['socket-a', 'socket-b']);

    await store.removeFromSet(`${prefix}:sockets`, 'socket-a');
    expect(await store.setMembers(`${prefix}:sockets`)).toEqual(['socket-b']);
  });

  it('deletes cache keys by pattern without touching other keys', async () => {
    const store = getKeyValueStore();
    await store.set(`${prefix}:feed:1`, 'x');
    await store.set(`${prefix}:feed:2`, 'y');
    await store.set(`${prefix}:keep`, 'z');

    expect(await store.deleteByPattern(`${prefix}:feed:*`)).toBe(2);
    expect(await store.get(`${prefix}:keep`)).toBe('z');
  });
});
