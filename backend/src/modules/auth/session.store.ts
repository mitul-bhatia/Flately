import crypto from 'crypto';
import { getKeyValueStore } from '../../config/kv';

/**
 * Refresh-token sessions.
 *
 * Refresh tokens are JWTs, but they are only honoured while their `jti` exists
 * in the shared store. That gives three things a stateless JWT cannot:
 *
 *  - logout actually revokes,
 *  - every refresh rotates the token (the old `jti` is deleted), and
 *  - replaying a rotated token is detected: the family it belongs to is
 *    revoked, so a stolen token cannot outlive the theft.
 */
const REFRESH_TTL_SECONDS = 7 * 24 * 60 * 60;

const SESSION_KEY_PREFIX = 'auth:session:';
const FAMILY_KEY_PREFIX = 'auth:family:';

export type RefreshSession = {
  userId: string;
  familyId: string;
};

export function newSessionId(): string {
  return crypto.randomUUID();
}

export async function registerSession(
  jti: string,
  session: RefreshSession,
  ttlSeconds = REFRESH_TTL_SECONDS,
): Promise<void> {
  const store = getKeyValueStore();
  await store.set(`${SESSION_KEY_PREFIX}${jti}`, JSON.stringify(session), ttlSeconds);
  await store.addToSet(`${FAMILY_KEY_PREFIX}${session.familyId}`, jti, ttlSeconds);
}

export async function readSession(jti: string): Promise<RefreshSession | null> {
  const store = getKeyValueStore();
  const raw = await store.get(`${SESSION_KEY_PREFIX}${jti}`);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as RefreshSession;
    return parsed.userId && parsed.familyId ? parsed : null;
  } catch {
    return null;
  }
}

export async function revokeSession(jti: string): Promise<void> {
  const store = getKeyValueStore();
  const session = await readSession(jti);
  await store.del(`${SESSION_KEY_PREFIX}${jti}`);
  if (session) {
    await store.removeFromSet(`${FAMILY_KEY_PREFIX}${session.familyId}`, jti);
  }
}

export async function revokeFamily(familyId: string): Promise<number> {
  const store = getKeyValueStore();
  const members = await store.setMembers(`${FAMILY_KEY_PREFIX}${familyId}`);
  if (members.length > 0) {
    await store.del(...members.map((jti) => `${SESSION_KEY_PREFIX}${jti}`));
  }
  await store.del(`${FAMILY_KEY_PREFIX}${familyId}`);
  return members.length;
}

export type RotationResult =
  | { status: 'rotated'; jti: string }
  | { status: 'reuse_detected'; revokedSessions: number }
  | { status: 'unknown' };

/**
 * Exchange one refresh session for the next one in the same family.
 * A missing session means the token was already rotated (or revoked): treat it
 * as reuse and burn the whole family.
 */
export async function rotateSession(
  previousJti: string,
  expected: RefreshSession,
  ttlSeconds = REFRESH_TTL_SECONDS,
): Promise<RotationResult> {
  const store = getKeyValueStore();
  const current = await readSession(previousJti);

  if (!current) {
    const revokedSessions = await revokeFamily(expected.familyId);
    return { status: 'reuse_detected', revokedSessions };
  }

  if (current.userId !== expected.userId || current.familyId !== expected.familyId) {
    const revokedSessions = await revokeFamily(current.familyId);
    return { status: 'reuse_detected', revokedSessions };
  }

  await store.del(`${SESSION_KEY_PREFIX}${previousJti}`);
  await store.removeFromSet(`${FAMILY_KEY_PREFIX}${current.familyId}`, previousJti);

  const nextJti = newSessionId();
  await registerSession(nextJti, current, ttlSeconds);

  return { status: 'rotated', jti: nextJti };
}

export async function countFamilySessions(familyId: string): Promise<number> {
  const store = getKeyValueStore();
  const members = await store.setMembers(`${FAMILY_KEY_PREFIX}${familyId}`);
  return members.length;
}

export const sessionStoreInternals = {
  REFRESH_TTL_SECONDS,
  SESSION_KEY_PREFIX,
  FAMILY_KEY_PREFIX,
};
