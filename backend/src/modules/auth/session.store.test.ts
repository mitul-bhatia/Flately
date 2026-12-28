import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryKeyValueStore, setKeyValueStore } from '../../config/kv';
import {
  countFamilySessions,
  newSessionId,
  readSession,
  registerSession,
  revokeFamily,
  revokeSession,
  rotateSession,
} from './session.store';

describe('refresh session store', () => {
  beforeEach(() => {
    setKeyValueStore(new InMemoryKeyValueStore());
  });

  it('registers a session that can be read back', async () => {
    const jti = newSessionId();
    await registerSession(jti, { userId: 'user-1', familyId: 'family-1' });
    expect(await readSession(jti)).toEqual({ userId: 'user-1', familyId: 'family-1' });
  });

  it('rotates to a new session id in the same family', async () => {
    const first = newSessionId();
    await registerSession(first, { userId: 'user-1', familyId: 'family-1' });

    const rotation = await rotateSession(first, { userId: 'user-1', familyId: 'family-1' });

    expect(rotation.status).toBe('rotated');
    if (rotation.status !== 'rotated') return;

    expect(rotation.jti).not.toBe(first);
    expect(await readSession(first)).toBeNull();
    expect(await readSession(rotation.jti)).toEqual({ userId: 'user-1', familyId: 'family-1' });
    expect(await countFamilySessions('family-1')).toBe(1);
  });

  it('treats a replayed refresh token as reuse and burns the family', async () => {
    const first = newSessionId();
    await registerSession(first, { userId: 'user-1', familyId: 'family-1' });
    const rotation = await rotateSession(first, { userId: 'user-1', familyId: 'family-1' });
    expect(rotation.status).toBe('rotated');

    const replay = await rotateSession(first, { userId: 'user-1', familyId: 'family-1' });

    expect(replay.status).toBe('reuse_detected');
    expect(await countFamilySessions('family-1')).toBe(0);
  });

  it('refuses a session presented under the wrong user', async () => {
    const jti = newSessionId();
    await registerSession(jti, { userId: 'user-1', familyId: 'family-1' });

    const result = await rotateSession(jti, { userId: 'attacker', familyId: 'family-1' });
    expect(result.status).toBe('reuse_detected');
    expect(await readSession(jti)).toBeNull();
  });

  it('revokes a single session and the whole family', async () => {
    const a = newSessionId();
    const b = newSessionId();
    await registerSession(a, { userId: 'user-1', familyId: 'family-2' });
    await registerSession(b, { userId: 'user-1', familyId: 'family-2' });

    await revokeSession(a);
    expect(await readSession(a)).toBeNull();
    expect(await readSession(b)).not.toBeNull();

    expect(await revokeFamily('family-2')).toBe(1);
    expect(await readSession(b)).toBeNull();
  });
});
