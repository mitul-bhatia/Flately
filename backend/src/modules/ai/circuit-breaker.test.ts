import { describe, expect, it } from 'vitest';
import { CircuitBreaker } from './circuit-breaker';

function makeBreaker(nowRef: { value: number }) {
  return new CircuitBreaker({
    failureThreshold: 3,
    cooldownMs: 30_000,
    now: () => nowRef.value,
  });
}

describe('CircuitBreaker', () => {
  it('stays closed while calls succeed', () => {
    const now = { value: 0 };
    const breaker = makeBreaker(now);
    for (let i = 0; i < 10; i += 1) {
      expect(breaker.canAttempt()).toBe(true);
      breaker.recordSuccess();
    }
    expect(breaker.currentState).toBe('closed');
  });

  it('opens after the failure threshold and fails fast', () => {
    const now = { value: 0 };
    const breaker = makeBreaker(now);

    breaker.recordFailure();
    breaker.recordFailure();
    expect(breaker.currentState).toBe('closed');

    breaker.recordFailure();
    expect(breaker.currentState).toBe('open');
    expect(breaker.canAttempt()).toBe(false);
  });

  it('allows one trial after the cooldown and closes on success', () => {
    const now = { value: 0 };
    const breaker = makeBreaker(now);
    breaker.recordFailure();
    breaker.recordFailure();
    breaker.recordFailure();

    now.value = 29_000;
    expect(breaker.canAttempt()).toBe(false);

    now.value = 30_001;
    expect(breaker.currentState).toBe('half_open');
    expect(breaker.canAttempt()).toBe(true);
    expect(breaker.canAttempt()).toBe(false);

    breaker.recordSuccess();
    expect(breaker.currentState).toBe('closed');
    expect(breaker.canAttempt()).toBe(true);
  });

  it('re-opens when the trial fails', () => {
    const now = { value: 0 };
    const breaker = makeBreaker(now);
    breaker.recordFailure();
    breaker.recordFailure();
    breaker.recordFailure();

    now.value = 31_000;
    expect(breaker.canAttempt()).toBe(true);
    breaker.recordFailure();

    expect(breaker.currentState).toBe('open');
    expect(breaker.canAttempt()).toBe(false);
  });
});
