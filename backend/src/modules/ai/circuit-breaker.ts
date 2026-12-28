/**
 * Minimal circuit breaker for the LLM dependency.
 *
 * Closed: requests flow. After `failureThreshold` consecutive failures it
 * opens and every caller fails fast (the brief service then falls back to the
 * deterministic rules brief). After `cooldownMs` one trial request is allowed;
 * success closes the breaker, failure re-opens it for another cooldown.
 *
 * The clock is injectable so the state machine can be tested without sleeping.
 */
export type CircuitState = 'closed' | 'open' | 'half_open';

export type CircuitBreakerOptions = {
  failureThreshold: number;
  cooldownMs: number;
  now?: () => number;
};

export class CircuitBreaker {
  private state: CircuitState = 'closed';
  private consecutiveFailures = 0;
  private openedAt = 0;
  private trialInFlight = false;
  private readonly now: () => number;

  constructor(private readonly options: CircuitBreakerOptions) {
    this.now = options.now ?? Date.now;
  }

  get currentState(): CircuitState {
    if (this.state === 'open' && this.now() - this.openedAt >= this.options.cooldownMs) {
      return 'half_open';
    }
    return this.state;
  }

  canAttempt(): boolean {
    const state = this.currentState;

    if (state === 'closed') {
      return true;
    }

    if (state === 'open') {
      return false;
    }

    // half_open: allow a single trial at a time.
    if (this.trialInFlight) {
      return false;
    }
    this.state = 'half_open';
    this.trialInFlight = true;
    return true;
  }

  recordSuccess(): void {
    this.state = 'closed';
    this.consecutiveFailures = 0;
    this.trialInFlight = false;
  }

  recordFailure(): void {
    this.trialInFlight = false;

    if (this.state === 'half_open') {
      this.open();
      return;
    }

    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= this.options.failureThreshold) {
      this.open();
    }
  }

  private open(): void {
    this.state = 'open';
    this.openedAt = this.now();
    this.consecutiveFailures = 0;
  }

  snapshot(): { state: CircuitState; consecutiveFailures: number; openedAt: number } {
    return {
      state: this.currentState,
      consecutiveFailures: this.consecutiveFailures,
      openedAt: this.openedAt,
    };
  }

  reset(): void {
    this.state = 'closed';
    this.consecutiveFailures = 0;
    this.openedAt = 0;
    this.trialInFlight = false;
  }
}
