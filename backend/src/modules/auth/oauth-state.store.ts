import crypto from 'crypto';
import { getKeyValueStore } from '../../config/kv';
import { createCodeChallenge, createCodeVerifier, isValidCodeVerifier } from './pkce';

/**
 * Short-lived OAuth artifacts live in the shared key/value store, not in a
 * process-local Map:
 *
 *  - the `state` entry binds the callback to the browser that started it and
 *    carries the PKCE verifier,
 *  - the `exchange` entry carries the session from the backend redirect to the
 *    SPA's one-time code exchange.
 *
 * Both are single-use: `take` reads and deletes in one atomic step, so a
 * replayed callback or exchange code fails closed even when several API
 * instances are serving requests.
 */
const STATE_TTL_SECONDS = 10 * 60;
const EXCHANGE_CODE_TTL_SECONDS = 15 * 60;

const STATE_KEY_PREFIX = 'auth:oauth:state:';
const EXCHANGE_KEY_PREFIX = 'auth:oauth:exchange:';

export type AuthorizationRequest = {
  codeVerifier: string;
  source?: string;
  redirectOrigin?: string;
};

export type StoredSession = {
  accessToken: string;
  refreshToken: string;
  user: {
    id: string;
    email: string;
    name: string | null;
    picture: string | null;
  };
};

export async function createAuthorizationRequest(
  input: Omit<AuthorizationRequest, 'codeVerifier'>,
): Promise<{ state: string; codeChallenge: string }> {
  const store = getKeyValueStore();
  const state = crypto.randomBytes(24).toString('hex');
  const codeVerifier = createCodeVerifier();

  await store.set(
    `${STATE_KEY_PREFIX}${state}`,
    JSON.stringify({ codeVerifier, source: input.source, redirectOrigin: input.redirectOrigin }),
    STATE_TTL_SECONDS,
  );

  return { state, codeChallenge: createCodeChallenge(codeVerifier) };
}

export async function consumeAuthorizationRequest(state: string): Promise<AuthorizationRequest> {
  const store = getKeyValueStore();
  const raw = await store.take(`${STATE_KEY_PREFIX}${state}`);

  if (!raw) {
    throw new Error('GOOGLE_STATE_INVALID');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('GOOGLE_STATE_INVALID');
  }

  const record = parsed as Record<string, unknown>;
  if (!isValidCodeVerifier(record.codeVerifier)) {
    throw new Error('GOOGLE_STATE_INVALID');
  }

  return {
    codeVerifier: record.codeVerifier,
    source: typeof record.source === 'string' ? record.source : undefined,
    redirectOrigin: typeof record.redirectOrigin === 'string' ? record.redirectOrigin : undefined,
  };
}

export async function storeExchangeCode(code: string, session: StoredSession): Promise<void> {
  const store = getKeyValueStore();
  await store.set(`${EXCHANGE_KEY_PREFIX}${code}`, JSON.stringify(session), EXCHANGE_CODE_TTL_SECONDS);
}

export async function consumeExchangeCode(code: string): Promise<StoredSession> {
  const store = getKeyValueStore();
  const raw = await store.take(`${EXCHANGE_KEY_PREFIX}${code}`);

  if (!raw) {
    throw new Error('GOOGLE_EXCHANGE_CODE_INVALID');
  }

  try {
    return JSON.parse(raw) as StoredSession;
  } catch {
    throw new Error('GOOGLE_EXCHANGE_CODE_INVALID');
  }
}

export const oauthStoreInternals = {
  STATE_TTL_SECONDS,
  EXCHANGE_CODE_TTL_SECONDS,
  STATE_KEY_PREFIX,
  EXCHANGE_KEY_PREFIX,
};
