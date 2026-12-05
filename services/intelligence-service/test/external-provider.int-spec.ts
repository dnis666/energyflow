import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import request from 'supertest';
import type { AnswerEngine, EngineInput, EngineResult } from '../src/llm/engine.js';
import { FakeUpstream } from './support/fake-upstream.js';
import { installFixtures } from './support/fixtures.js';
import { createTestApp, type TestApp } from './support/app.js';
import { tokenFactory } from './support/tokens.js';

class ScriptedEngine implements AnswerEngine {
  readonly provider = 'openai-compatible';
  readonly model = 'gpt-4o-mini';
  mode: 'ok' | 'fail' = 'ok';
  questions: string[] = [];

  isAvailable() {
    return true;
  }

  async run(input: EngineInput): Promise<EngineResult> {
    this.questions.push(input.question);
    if (this.mode === 'fail') throw new Error('provider timeout');
    const out = await input.executeTool('get_financial_risk', { limit: 2 });
    const outputs = new Map([[out.tool, out]]);
    return {
      rendered: { ...input.render(outputs), answer: 'Resposta do modelo externo.' },
      intent: input.intent,
      confidence: 0.7,
      provider: this.provider,
      model: this.model,
      promptTokens: 6000,
      completionTokens: 1000,
      outputs,
    };
  }
}

describe('external provider path', () => {
  const engine = new ScriptedEngine();
  let upstream: FakeUpstream;
  let t: TestApp;
  let fin: string;

  beforeAll(async () => {
    const tokens = await tokenFactory();
    upstream = new FakeUpstream();
    installFixtures(upstream);
    t = await createTestApp(tokens, await upstream.start(), { external: engine, env: { AI_DAILY_TOKENS_PER_ORG: '8000' } });
    fin = await tokens.token('financeiro', ['FINANCIAL_ANALYST']);
  });

  afterAll(async () => {
    await t.app.close();
    await upstream.stop();
  });

  const ask = (q: string) => request(t.app.getHttpServer()).post('/api/v1/intelligence/ask').set('authorization', `Bearer ${fin}`).send({ question: q });

  it('falls back to the deterministic engine when the provider fails', async () => {
    engine.mode = 'fail';
    const res = await ask('Quais faturas exigem atenção imediata?');
    engine.mode = 'ok';
    expect(res.status).toBe(200);
    expect(res.body.degraded).toBe(true);
    expect(res.body.usage.provider).toBe('local');
    expect(res.body.findings.some((f: { title: string }) => f.title === 'Resposta gerada pelo motor local')).toBe(true);
  });

  it('uses the external engine, records tokens and estimated cost, and redacts the question it receives', async () => {
    const res = await ask('Quais clientes apresentam o maior risco financeiro? CNPJ 12.345.678/0001-90');
    expect(res.status).toBe(200);
    expect(res.body.answer).toBe('Resposta do modelo externo.');
    expect(res.body.usage).toEqual({ provider: 'openai-compatible', model: 'gpt-4o-mini', promptTokens: 6000, completionTokens: 1000, costUsd: '0.001500' });
    expect(res.body.sources[0].service).toBe('financial-service');
    expect(engine.questions[0]).not.toContain('345.678');
    expect(t.store.usage.at(-1)).toMatchObject({ provider: 'openai-compatible', promptTokens: 6000, outcome: 'ANSWERED', toolsCalled: ['get_financial_risk'] });
  });

  it('returns 429 once the org daily token budget is spent', async () => {
    const res = await ask('Quais clientes apresentam o maior risco financeiro?');
    expect(res.status).toBe(429);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.body.type).toContain('ai-budget-exceeded');
    expect(res.body.detail).toContain('orçamento diário de IA');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });
});
