import { describe, expect, it } from '@jest/globals';
import { loadConfig } from '../config/app-config.js';
import { ProblemException } from '../common/problem.js';
import { BudgetService } from './budget.service.js';
import { MemoryCounters } from './counters.js';
import { estimateCostUsd } from './pricing.js';

const ORG = '0b7c1c2e-5f6a-4b8e-9a51-6f2d0c1a0001';

function setup(env: Record<string, string> = {}) {
  let now = new Date('2026-12-04T10:00:30Z');
  const counters = new MemoryCounters(() => now.getTime());
  const svc = new BudgetService(loadConfig({ AI_DAILY_TOKENS_PER_ORG: '10000', AI_DAILY_COST_USD_PER_ORG: '0.05', AI_USER_RATE_LIMIT_PER_MINUTE: '3', ...env }), counters);
  svc.now = () => now;
  return { svc, counters, setNow: (d: string) => (now = new Date(d)) };
}

const status = async (p: Promise<unknown>) => {
  try {
    await p;
    return 200;
  } catch (e) {
    return (e as ProblemException).getStatus();
  }
};

describe('BudgetService', () => {
  it('rate limits per user per minute and resets on the next minute', async () => {
    const { svc, setNow } = setup();
    for (let i = 0; i < 3; i++) await svc.enforceRateLimit(ORG, 'u1');
    const err = await svc.enforceRateLimit(ORG, 'u1').catch((e) => e as ProblemException);
    expect(err).toBeInstanceOf(ProblemException);
    expect((err as ProblemException).getStatus()).toBe(429);
    expect((err as ProblemException).extensions['retryAfterSeconds']).toBe(30);
    expect(await status(svc.enforceRateLimit(ORG, 'u2'))).toBe(200);
    setNow('2026-12-04T10:01:01Z');
    expect(await status(svc.enforceRateLimit(ORG, 'u1'))).toBe(200);
  });

  it('enforces the per-org daily token budget, including the pre-flight estimate', async () => {
    const { svc } = setup();
    expect(await status(svc.enforceBudget(ORG, 2000))).toBe(200);
    await svc.record(ORG, 9000, '0.001000');
    expect(await status(svc.enforceBudget(ORG, 0))).toBe(200);
    expect(await status(svc.enforceBudget(ORG, 2000))).toBe(429);
    await svc.record(ORG, 1000, '0.000100');
    const err = (await svc.enforceBudget(ORG, 0).catch((e) => e)) as ProblemException;
    expect(err.getStatus()).toBe(429);
    expect(err.slug).toBe('ai-budget-exceeded');
    expect(err.message).toContain('orçamento diário');
    expect(await status(svc.enforceBudget('other-org', 0))).toBe(200);
  });

  it('enforces the cost budget and renews it the next UTC day', async () => {
    const { svc, setNow } = setup();
    await svc.record(ORG, 10, '0.050001');
    expect((await svc.status(ORG)).exhausted).toBe(true);
    expect(await status(svc.enforceBudget(ORG, 0))).toBe(429);
    setNow('2026-12-05T00:00:01Z');
    expect(await status(svc.enforceBudget(ORG, 0))).toBe(200);
  });

  it('local engine usage costs nothing and is not counted', async () => {
    const { svc } = setup();
    await svc.record(ORG, 0, '0.000000');
    expect((await svc.status(ORG)).tokensUsed).toBe(0);
  });
});

describe('estimateCostUsd', () => {
  const table = loadConfig({}).priceTable;
  it('uses the configured price per 1M tokens', () => {
    expect(estimateCostUsd(table, 'openai-compatible', 'gpt-4o-mini', 1_000_000, 1_000_000)).toBe('0.750000');
    expect(estimateCostUsd(table, 'openai-compatible', 'unknown-model', 1000, 500)).toBe('0.002500');
    expect(estimateCostUsd(table, 'local', 'deterministic-v1', 1000, 500)).toBe('0.000000');
  });

  it('accepts a JSON override and rejects malformed tables', () => {
    expect(loadConfig({ LLM_PRICE_TABLE: '{"my-model":{"input":1,"output":2}}' }).priceTable['my-model']).toEqual({ input: 1, output: 2 });
    expect(() => loadConfig({ LLM_PRICE_TABLE: 'nope' })).toThrow();
  });
});
