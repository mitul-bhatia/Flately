import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryKeyValueStore, setKeyValueStore } from '../../config/kv';
import { consumeAiQuota, readAiQuota, secondsUntilUtcMidnight } from './quota';

describe('ai quota', () => {
  beforeEach(() => {
    setKeyValueStore(new InMemoryKeyValueStore());
  });

  it('allows calls up to the limit and then refuses', async () => {
    const now = new Date('2026-12-28T10:00:00Z');

    const first = await consumeAiQuota('user-1', 2, now);
    expect(first.allowed).toBe(true);
    expect(first.remaining).toBe(1);

    const second = await consumeAiQuota('user-1', 2, now);
    expect(second.allowed).toBe(true);
    expect(second.remaining).toBe(0);

    const third = await consumeAiQuota('user-1', 2, now);
    expect(third.allowed).toBe(false);
    expect(third.remaining).toBe(0);
  });

  it('counts each user separately and resets on a new day', async () => {
    const day1 = new Date('2026-12-28T10:00:00Z');
    const day2 = new Date('2026-12-29T00:05:00Z');

    await consumeAiQuota('user-1', 1, day1);
    expect((await consumeAiQuota('user-1', 1, day1)).allowed).toBe(false);
    expect((await consumeAiQuota('user-2', 1, day1)).allowed).toBe(true);
    expect((await consumeAiQuota('user-1', 1, day2)).allowed).toBe(true);
  });

  it('reads quota without consuming it', async () => {
    const now = new Date('2026-12-28T10:00:00Z');
    await consumeAiQuota('user-1', 5, now);
    const read = await readAiQuota('user-1', 5, now);
    expect(read.used).toBe(1);
    expect(read.remaining).toBe(4);
  });

  it('reports seconds until the quota window resets', () => {
    expect(secondsUntilUtcMidnight(new Date('2026-12-28T23:59:00Z'))).toBe(60);
  });
});
