import { describe, expect, it } from '@jest/globals';
import { CircuitBreaker, CircuitOpenError, RetryableError, withRetry } from './resilience.js';

describe('CircuitBreaker', () => {
  it('opens after N consecutive failures, half-opens after the reset window, closes on success', async () => {
    let now = 0;
    const cb = new CircuitBreaker(2, 1000, () => now);
    const fail = () => cb.exec(() => Promise.reject(new Error('boom')));
    await expect(fail()).rejects.toThrow('boom');
    await expect(fail()).rejects.toThrow('boom');
    expect(cb.state).toBe('OPEN');
    await expect(cb.exec(() => Promise.resolve(1))).rejects.toBeInstanceOf(CircuitOpenError);
    now = 1001;
    expect(cb.state).toBe('HALF_OPEN');
    await expect(cb.exec(() => Promise.resolve(42))).resolves.toBe(42);
    expect(cb.state).toBe('CLOSED');
  });

  it('a failed half-open trial re-opens immediately', async () => {
    let now = 0;
    const cb = new CircuitBreaker(1, 100, () => now);
    await expect(cb.exec(() => Promise.reject(new Error('x')))).rejects.toThrow();
    now = 200;
    await expect(cb.exec(() => Promise.reject(new Error('y')))).rejects.toThrow('y');
    expect(cb.state).toBe('OPEN');
  });
});

describe('withRetry', () => {
  it('retries retryable errors with backoff, then succeeds', async () => {
    const waits: number[] = [];
    let n = 0;
    const out = await withRetry(
      async () => {
        if (n++ < 2) throw new RetryableError('503');
        return 'ok';
      },
      { retries: 3, baseMs: 100, sleep: async (ms) => void waits.push(ms) },
    );
    expect(out).toBe('ok');
    expect(waits).toHaveLength(2);
    expect(waits[1]).toBeGreaterThanOrEqual(200);
  });

  it('does not retry non-retryable errors and honours the retry budget', async () => {
    let n = 0;
    await expect(withRetry(async () => { n++; throw new Error('400'); }, { retries: 3, sleep: async () => undefined })).rejects.toThrow('400');
    expect(n).toBe(1);
    n = 0;
    await expect(withRetry(async () => { n++; throw new RetryableError('503'); }, { retries: 2, sleep: async () => undefined })).rejects.toThrow('503');
    expect(n).toBe(3);
  });
});
