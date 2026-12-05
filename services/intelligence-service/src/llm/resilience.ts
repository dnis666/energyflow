export class CircuitOpenError extends Error {
  constructor(readonly retryInMs: number) {
    super(`circuit open, retry in ${retryInMs}ms`);
  }
}

/** Consecutive-failure circuit breaker: CLOSED → OPEN after N failures → HALF_OPEN after resetMs (one trial call). */
export class CircuitBreaker {
  private failures = 0;
  private openedAt: number | null = null;
  private trialInFlight = false;

  constructor(
    private readonly threshold: number,
    private readonly resetMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  get state(): 'CLOSED' | 'OPEN' | 'HALF_OPEN' {
    if (this.openedAt == null) return 'CLOSED';
    return this.now() - this.openedAt >= this.resetMs ? 'HALF_OPEN' : 'OPEN';
  }

  async exec<T>(fn: () => Promise<T>): Promise<T> {
    const state = this.state;
    if (state === 'OPEN') throw new CircuitOpenError(this.resetMs - (this.now() - this.openedAt!));
    if (state === 'HALF_OPEN') {
      if (this.trialInFlight) throw new CircuitOpenError(this.resetMs);
      this.trialInFlight = true;
    }
    try {
      const result = await fn();
      this.failures = 0;
      this.openedAt = null;
      return result;
    } catch (e) {
      this.failures++;
      if (state === 'HALF_OPEN' || this.failures >= this.threshold) this.openedAt = this.now();
      throw e;
    } finally {
      if (state === 'HALF_OPEN') this.trialInFlight = false;
    }
  }
}

export class RetryableError extends Error {
  constructor(
    message: string,
    readonly retryAfterMs?: number,
  ) {
    super(message);
  }
}

export async function withRetry<T>(
  fn: (attempt: number) => Promise<T>,
  opts: { retries: number; baseMs?: number; maxMs?: number; sleep?: (ms: number) => Promise<void> },
): Promise<T> {
  const base = opts.baseMs ?? 300;
  const max = opts.maxMs ?? 4000;
  const sleep = opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn(attempt);
    } catch (e) {
      if (!(e instanceof RetryableError) || attempt >= opts.retries) throw e;
      const backoff = Math.min(max, base * 2 ** attempt);
      const jitter = Math.random() * backoff * 0.2;
      await sleep(Math.max(e.retryAfterMs ?? 0, backoff + jitter));
    }
  }
}
