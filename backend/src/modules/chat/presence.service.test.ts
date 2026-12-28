import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryKeyValueStore, setKeyValueStore } from '../../config/kv';
import { getPresence, markOffline, markOnline } from './presence.service';

describe('presence', () => {
  beforeEach(() => {
    setKeyValueStore(new InMemoryKeyValueStore());
  });

  it('reports a user online while any instance holds a socket', async () => {
    await markOnline('user-1', 'socket-a');
    await markOnline('user-1', 'socket-b');

    const presence = await getPresence(['user-1']);
    expect(presence['user-1'].online).toBe(true);
    expect(presence['user-1'].connections).toBe(2);
  });

  it('stays online until the last socket disconnects', async () => {
    await markOnline('user-1', 'socket-a');
    await markOnline('user-1', 'socket-b');

    await markOffline('user-1', 'socket-a');
    expect((await getPresence(['user-1']))['user-1'].online).toBe(true);

    await markOffline('user-1', 'socket-b');
    const offline = (await getPresence(['user-1']))['user-1'];
    expect(offline.online).toBe(false);
    expect(offline.lastSeenAt).not.toBeNull();
  });

  it('returns an entry for users it has never seen', async () => {
    const presence = await getPresence(['stranger']);
    expect(presence.stranger).toEqual({ online: false, connections: 0, lastSeenAt: null });
  });
});
