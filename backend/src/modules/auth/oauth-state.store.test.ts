import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryKeyValueStore, setKeyValueStore } from '../../config/kv';
import {
  consumeAuthorizationRequest,
  consumeExchangeCode,
  createAuthorizationRequest,
  storeExchangeCode,
} from './oauth-state.store';

describe('oauth state store', () => {
  let clock = 1_700_000_000_000;

  beforeEach(() => {
    clock = 1_700_000_000_000;
    setKeyValueStore(new InMemoryKeyValueStore(() => clock));
  });

  it('round-trips the state with its PKCE verifier, once', async () => {
    const { state, codeChallenge } = await createAuthorizationRequest({
      source: 'app',
      redirectOrigin: 'https://flately.example',
    });

    expect(codeChallenge).toHaveLength(43);

    const request = await consumeAuthorizationRequest(state);
    expect(request.codeVerifier).toHaveLength(64);
    expect(request.source).toBe('app');
    expect(request.redirectOrigin).toBe('https://flately.example');

    await expect(consumeAuthorizationRequest(state)).rejects.toThrow('GOOGLE_STATE_INVALID');
  });

  it('rejects a state it never issued', async () => {
    await expect(consumeAuthorizationRequest('made-up')).rejects.toThrow('GOOGLE_STATE_INVALID');
  });

  it('expires the state after ten minutes', async () => {
    const { state } = await createAuthorizationRequest({});
    clock += 10 * 60 * 1000 + 1;
    await expect(consumeAuthorizationRequest(state)).rejects.toThrow('GOOGLE_STATE_INVALID');
  });

  it('lets the exchange code be redeemed once', async () => {
    const session = {
      accessToken: 'access',
      refreshToken: 'refresh',
      user: { id: 'u1', email: 'a@b.c', name: 'A', picture: null },
    };

    await storeExchangeCode('code-1', session);
    expect(await consumeExchangeCode('code-1')).toEqual(session);
    await expect(consumeExchangeCode('code-1')).rejects.toThrow('GOOGLE_EXCHANGE_CODE_INVALID');
  });
});
