import { describe, expect, it } from '@jest/globals';
import { loadConfig } from '../config/app-config.js';
import type { EngineInput } from './engine.js';
import { LlmProtocolError, OpenAiCompatibleEngine } from './openai-compatible.engine.js';
import { CircuitOpenError } from './resilience.js';

const cfg = { ...loadConfig({}).llm, baseUrl: 'http://llm.test/v1', apiKey: 'sk-test', model: 'gpt-4o-mini', maxRetries: 0, breakerFailureThreshold: 2 };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const finalAnswer = {
  answer: 'O cliente Alfa concentra o risco.',
  intent: 'FINANCIAL_RISK',
  confidence: 0.8,
  findings: [{ title: 'Alfa', detail: 'exposição alta', severity: 'HIGH' }],
  suggestedActions: [
    { type: 'REVIEW_CREDIT_LIMIT', description: 'Revisar limite da Alfa', requiresApproval: true, targetId: 'c-1' },
    { type: 'CONTACT_CUSTOMER', description: 'Contato', requiresApproval: true, targetId: 'invented-id' },
  ],
};

function input(executed: { name: string; args: unknown }[]): EngineInput {
  return {
    question: 'Quais clientes apresentam o maior risco financeiro? CNPJ 12.***.***/****-90',
    intent: 'FINANCIAL_RISK',
    confidence: 0.8,
    entities: {},
    plannedTools: ['get_financial_risk'],
    allowedTools: [{ name: 'get_financial_risk', description: 'd', parameters: { type: 'object' }, allowedRoles: ['ADMIN'], domain: 'x', run: async () => ({}) as never }],
    executeTool: async (name, args) => {
      executed.push({ name, args });
      return {
        tool: 'get_financial_risk',
        result: { rows: [{ customerId: 'c-1', customerName: 'Alfa 12.345.678/0001-90', contact: 'ana@alfa.com' }] },
        sources: [{ service: 'financial-service', endpoint: 'GET /x', retrievedAt: 'now', recordIds: ['c-1'] }],
        warnings: [],
      };
    },
    render: (outputs) => ({ answer: 'grounded', findings: [], data: { tools: [...outputs.keys()] }, suggestedActions: [] }),
  };
}

describe('OpenAiCompatibleEngine', () => {
  it('runs the tool-calling loop, redacts tool data and returns a validated structured answer', async () => {
    const bodies: any[] = [];
    const responses = [
      json({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 't1', type: 'function', function: { name: 'get_financial_risk', arguments: '{"limit":3}' } }] }, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 100, completion_tokens: 10 } }),
      json({ choices: [{ message: { role: 'assistant', content: JSON.stringify(finalAnswer) }, finish_reason: 'stop' }], usage: { prompt_tokens: 200, completion_tokens: 50 } }),
    ];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return responses.shift()!;
    }) as unknown as typeof fetch;
    const engine = new OpenAiCompatibleEngine(cfg, fetchImpl);
    const executed: { name: string; args: unknown }[] = [];
    const res = await engine.run(input(executed));

    expect(executed).toEqual([{ name: 'get_financial_risk', args: { limit: 3 } }]);
    expect(res).toMatchObject({ intent: 'FINANCIAL_RISK', promptTokens: 300, completionTokens: 60, provider: 'openai-compatible', model: 'gpt-4o-mini' });
    expect(res.rendered.data).toEqual({ tools: ['get_financial_risk'] });
    expect(res.rendered.suggestedActions[0].target).toEqual({ kind: 'customer', id: 'c-1' });
    expect(res.rendered.suggestedActions[1].target).toBeUndefined();
    expect(bodies[0].messages[0].role).toBe('system');
    expect(bodies[0].messages[0].content).not.toContain('Quais clientes');
    expect(bodies[0].tools[0].function.name).toBe('get_financial_risk');
    const toolMsg = bodies[1].messages.find((m: { role: string }) => m.role === 'tool');
    expect(toolMsg.content).toMatch(/^<tool_data>/);
    expect(toolMsg.content).not.toContain('345.678');
    expect(toolMsg.content).not.toContain('ana@alfa.com');
    expect(JSON.stringify(bodies)).not.toContain('sk-test');
  });

  it('asks once for a repair when the output does not match the schema, then fails', async () => {
    const responses = [
      json({ choices: [{ message: { role: 'assistant', content: 'Claro! O risco é alto.' }, finish_reason: 'stop' }] }),
      json({ choices: [{ message: { role: 'assistant', content: '{"answer":"x"}' }, finish_reason: 'stop' }] }),
    ];
    const engine = new OpenAiCompatibleEngine(cfg, (async () => responses.shift()!) as unknown as typeof fetch);
    await expect(engine.run(input([]))).rejects.toBeInstanceOf(LlmProtocolError);
  });

  it('opens the circuit after repeated provider failures', async () => {
    const engine = new OpenAiCompatibleEngine(cfg, (async () => json({ error: 'down' }, 503)) as unknown as typeof fetch);
    await expect(engine.run(input([]))).rejects.toThrow();
    await expect(engine.run(input([]))).rejects.toThrow();
    expect(engine.isAvailable()).toBe(false);
    await expect(engine.run(input([]))).rejects.toBeInstanceOf(CircuitOpenError);
  });

  it('is unavailable without base URL or key', () => {
    expect(new OpenAiCompatibleEngine({ ...cfg, apiKey: undefined }).isAvailable()).toBe(false);
  });
});
