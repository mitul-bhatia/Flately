import crypto from 'crypto';

/**
 * PKCE (RFC 7636) helpers for the Google authorization-code flow.
 *
 * The verifier never leaves the server: it is stored next to the OAuth state
 * and presented only on the token exchange, so a leaked authorization code is
 * useless on its own.
 */
export function createCodeVerifier(byteLength = 48): string {
  return crypto.randomBytes(byteLength).toString('base64url');
}

export function createCodeChallenge(verifier: string): string {
  return crypto.createHash('sha256').update(verifier).digest('base64url');
}

const VERIFIER_PATTERN = /^[A-Za-z0-9\-._~]{43,128}$/;

export function isValidCodeVerifier(value: unknown): value is string {
  return typeof value === 'string' && VERIFIER_PATTERN.test(value);
}
