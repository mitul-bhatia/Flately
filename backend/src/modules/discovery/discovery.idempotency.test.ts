import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryKeyValueStore, setKeyValueStore } from '../../config/kv';

const { prismaMock, findMatchesForUserMock, assertOnboardingCompletedMock, checkAndCreateMatchMock } =
  vi.hoisted(() => ({
    prismaMock: {
      swipe: { findMany: vi.fn(), upsert: vi.fn() },
      profile: { findMany: vi.fn(), findUnique: vi.fn() },
      preference: { findMany: vi.fn(), findUnique: vi.fn() },
    },
    findMatchesForUserMock: vi.fn(),
    assertOnboardingCompletedMock: vi.fn(),
    checkAndCreateMatchMock: vi.fn(),
  }));

vi.mock('../../config/prisma', () => ({ default: prismaMock }));
vi.mock('../matching/matching.service', () => ({
  findMatchesForUser: findMatchesForUserMock,
  assertOnboardingCompleted: assertOnboardingCompletedMock,
}));
vi.mock('../matches/matches.service', () => ({ checkAndCreateMatch: checkAndCreateMatchMock }));

import { swipeUser } from './discovery.service';

describe('swipe idempotency', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setKeyValueStore(new InMemoryKeyValueStore());
    assertOnboardingCompletedMock.mockResolvedValue(undefined);
    prismaMock.swipe.upsert.mockResolvedValue({ id: 'swipe-1', action: 'like' });
    checkAndCreateMatchMock.mockResolvedValue({ matched: true });
  });

  it('replays the stored result for the same Idempotency-Key', async () => {
    const first = await swipeUser('user-1', 'user-2', 'like', { idempotencyKey: 'tap-1' });
    const second = await swipeUser('user-1', 'user-2', 'like', { idempotencyKey: 'tap-1' });

    expect(prismaMock.swipe.upsert).toHaveBeenCalledTimes(1);
    expect(checkAndCreateMatchMock).toHaveBeenCalledTimes(1);
    expect(second).toEqual(first);
    expect((second as { matched: boolean }).matched).toBe(true);
  });

  it('treats a different key as a separate swipe', async () => {
    await swipeUser('user-1', 'user-2', 'like', { idempotencyKey: 'tap-1' });
    await swipeUser('user-1', 'user-3', 'like', { idempotencyKey: 'tap-2' });
    expect(prismaMock.swipe.upsert).toHaveBeenCalledTimes(2);
  });

  it('keeps working without a key', async () => {
    await swipeUser('user-1', 'user-2', 'like');
    await swipeUser('user-1', 'user-2', 'like');
    expect(prismaMock.swipe.upsert).toHaveBeenCalledTimes(2);
  });

  it('rejects a duplicate that is still in flight', async () => {
    // Simulate another request holding the in-flight lock for this key.
    await setKeyValueStore(new InMemoryKeyValueStore());
    const store = (await import('../../config/kv')).getKeyValueStore();
    await store.setIfAbsent('idem:swipe:user-1:tap-9:lock', '1', 30);

    await expect(
      swipeUser('user-1', 'user-2', 'like', { idempotencyKey: 'tap-9' }),
    ).rejects.toThrow('SWIPE_IN_PROGRESS');
  });
});
