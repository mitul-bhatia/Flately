import { getKeyValueStore } from '../../config/kv';

/**
 * Online presence, kept in the shared store rather than in a per-process map.
 *
 * With more than one API instance a socket only exists on the instance that
 * accepted it, so an in-memory "who is online" map answers wrongly as soon as
 * traffic is load balanced. Each instance adds its own socket ids to a set per
 * user; the user is online while that set is non-empty. The set carries a TTL so
 * an instance that dies without disconnecting leaves no ghost presence behind.
 */
const SOCKET_SET_TTL_SECONDS = 300;
const LAST_SEEN_KEY = (userId: string) => `presence:lastseen:${userId}`;
const SOCKETS_KEY = (userId: string) => `presence:sockets:${userId}`;

export type Presence = {
  online: boolean;
  connections: number;
  lastSeenAt: string | null;
};

export async function markOnline(userId: string, socketId: string): Promise<void> {
  const store = getKeyValueStore();
  await store.addToSet(SOCKETS_KEY(userId), socketId, SOCKET_SET_TTL_SECONDS);
  await store.set(LAST_SEEN_KEY(userId), new Date().toISOString());
}

export async function touchPresence(userId: string, socketId: string): Promise<void> {
  const store = getKeyValueStore();
  await store.addToSet(SOCKETS_KEY(userId), socketId, SOCKET_SET_TTL_SECONDS);
}

export async function markOffline(userId: string, socketId: string): Promise<void> {
  const store = getKeyValueStore();
  await store.removeFromSet(SOCKETS_KEY(userId), socketId);

  const remaining = await store.setMembers(SOCKETS_KEY(userId));
  if (remaining.length === 0) {
    await store.set(LAST_SEEN_KEY(userId), new Date().toISOString());
  }
}

export async function getPresence(userIds: string[]): Promise<Record<string, Presence>> {
  const store = getKeyValueStore();
  const unique = [...new Set(userIds.filter(Boolean))];

  const entries = await Promise.all(
    unique.map(async (userId) => {
      const [members, lastSeenAt] = await Promise.all([
        store.setMembers(SOCKETS_KEY(userId)),
        store.get(LAST_SEEN_KEY(userId)),
      ]);

      return [
        userId,
        {
          online: members.length > 0,
          connections: members.length,
          lastSeenAt: lastSeenAt ?? null,
        },
      ] as const;
    }),
  );

  return Object.fromEntries(entries);
}
