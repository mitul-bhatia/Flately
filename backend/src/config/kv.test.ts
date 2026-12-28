import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryKeyValueStore, getKeyValueStore, setKeyValueStore } from './kv';

describe('InMemoryKeyValueStore', () => {
  let clock = 1_700_000_000_000;
  let store: InMemoryKeyValueStore;

  beforeEach(() => {
    clock = 1_700_000_000_000;
    store = new InMemoryKeyValueStore(() => clock);
    setKeyValueStore(store);
  });

  it('expires values after their TTL', async () => {
    await store.set('k', 'v', 10);
    expect(await store.get('k')).toBe('v');

    clock += 9_000;
    expect(await store.get('k')).toBe('v');

    clock += 2_000;
    expect(await store.get('k')).toBeNull();
  });

  it('only lets the first setIfAbsent caller win', async () => {
    expect(await store.setIfAbsent('lock', 'a', 30)).toBe(true);
    expect(await store.setIfAbsent('lock', 'b', 30)).toBe(false);
    expect(await store.get('lock')).toBe('a');

    clock += 31_000;
    expect(await store.setIfAbsent('lock', 'c', 30)).toBe(true);
  });

  it('takes a value exactly once', async () => {
    await store.set('code', 'abc', 60);
    expect(await store.take('code')).toBe('abc');
    expect(await store.take('code')).toBeNull();
  });

  it('increments with a fixed window', async () => {
    expect(await store.increment('q', 60)).toBe(1);
    expect(await store.increment('q', 60)).toBe(2);
    clock += 61_000;
    expect(await store.increment('q', 60)).toBe(1);
  });

  it('tracks set membership', async () => {
    await store.addToSet('presence:u1', 'socket-a');
    await store.addToSet('presence:u1', 'socket-b');
    expect((await store.setMembers('presence:u1')).sort()).toEqual(['socket-a', 'socket-b']);

    await store.removeFromSet('presence:u1', 'socket-a');
    expect(await store.setMembers('presence:u1')).toEqual(['socket-b']);
  });

  it('deletes keys by prefix pattern', async () => {
    await store.set('feed:a', '1');
    await store.set('feed:b', '2');
    await store.set('other:c', '3');

    expect(await store.deleteByPattern('feed:*')).toBe(2);
    expect(await store.get('feed:a')).toBeNull();
    expect(await store.get('other:c')).toBe('3');
  });

  it('is the store returned when Redis is not configured', async () => {
    setKeyValueStore(null);
    expect(getKeyValueStore().kind).toBe('memory');
  });
});
