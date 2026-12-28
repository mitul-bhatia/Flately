import { getKeyValueStore } from '../../config/kv';

/**
 * Per-user daily quota for AI generation, kept in the shared store so the limit
 * is global rather than per instance.
 *
 * Cache hits and rule-based fallbacks do not consume quota: the user only pays
 * for a model call, which is also what keeps the feature affordable.
 */
const WINDOW_SECONDS = 24 * 60 * 60;

export type QuotaResult = {
  allowed: boolean;
  used: number;
  limit: number;
  remaining: number;
  resetInSeconds: number;
};

function quotaKey(userId: string, now: Date): string {
  const day = now.toISOString().slice(0, 10);
  return `ai:quota:${userId}:${day}`;
}

export async function consumeAiQuota(
  userId: string,
  limit: number,
  now: Date = new Date(),
): Promise<QuotaResult> {
  const store = getKeyValueStore();
  const key = quotaKey(userId, now);
  const used = await store.increment(key, WINDOW_SECONDS);

  return {
    allowed: used <= limit,
    used,
    limit,
    remaining: Math.max(0, limit - used),
    resetInSeconds: secondsUntilUtcMidnight(now),
  };
}

export async function readAiQuota(
  userId: string,
  limit: number,
  now: Date = new Date(),
): Promise<QuotaResult> {
  const store = getKeyValueStore();
  const raw = await store.get(quotaKey(userId, now));
  const used = Number(raw ?? '0');

  return {
    allowed: used < limit,
    used,
    limit,
    remaining: Math.max(0, limit - used),
    resetInSeconds: secondsUntilUtcMidnight(now),
  };
}

export function secondsUntilUtcMidnight(now: Date): number {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  return Math.max(1, Math.round((next.getTime() - now.getTime()) / 1000));
}
