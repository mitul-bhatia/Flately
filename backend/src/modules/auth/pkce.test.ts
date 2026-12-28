import crypto from 'crypto';
import { describe, expect, it } from 'vitest';
import { createCodeChallenge, createCodeVerifier, isValidCodeVerifier } from './pkce';

describe('pkce', () => {
  it('creates a verifier that satisfies the RFC 7636 character set and length', () => {
    const verifier = createCodeVerifier();
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    expect(verifier.length).toBeLessThanOrEqual(128);
    expect(isValidCodeVerifier(verifier)).toBe(true);
  });

  it('derives the S256 challenge exactly as the spec defines it', () => {
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    const expected = crypto.createHash('sha256').update(verifier).digest('base64url');
    expect(createCodeChallenge(verifier)).toBe(expected);
    expect(createCodeChallenge(verifier)).not.toContain('=');
  });

  it('creates a different verifier every time', () => {
    expect(createCodeVerifier()).not.toBe(createCodeVerifier());
  });

  it('rejects values outside the allowed shape', () => {
    expect(isValidCodeVerifier('short')).toBe(false);
    expect(isValidCodeVerifier('a'.repeat(129))).toBe(false);
    expect(isValidCodeVerifier('has spaces in it and is long enough to pass length')).toBe(false);
    expect(isValidCodeVerifier(undefined)).toBe(false);
  });
});
