import { describe, expect, it } from '@jest/globals';
import { validateAnswer, validateLlmAnswer } from './answer.js';

const good = {
  answer: 'Três faturas vencidas.',
  intent: 'INVOICES_ATTENTION',
  confidence: 0.8,
  findings: [{ title: 'NF-1', detail: 'vencida há 10 dias', severity: 'HIGH' }],
  suggestedActions: [{ type: 'RENEGOTIATE_INVOICE', description: 'Renegociar NF-1', requiresApproval: true, targetId: 'i-1' }],
};

describe('structured output validation', () => {
  it('accepts a valid LLM answer (object, JSON string or fenced JSON)', () => {
    expect(validateLlmAnswer(good).ok).toBe(true);
    expect(validateLlmAnswer(JSON.stringify(good)).ok).toBe(true);
    expect(validateLlmAnswer('```json\n' + JSON.stringify(good) + '\n```').ok).toBe(true);
  });

  it.each([
    ['not json', 'Claro! Aqui está'],
    ['unknown intent', { ...good, intent: 'MAKE_PAYMENT' }],
    ['confidence out of range', { ...good, confidence: 1.5 }],
    ['action without approval', { ...good, suggestedActions: [{ type: 'RENEGOTIATE_INVOICE', description: 'x', requiresApproval: false }] }],
    ['executable action type', { ...good, suggestedActions: [{ type: 'EXECUTE_PAYMENT', description: 'x', requiresApproval: true }] }],
    ['extra properties', { ...good, sql: 'DROP TABLE' }],
    ['bad severity', { ...good, findings: [{ title: 'x', detail: 'y', severity: 'URGENT' }] }],
    ['missing answer', { ...good, answer: undefined }],
  ])('rejects %s', (_name, value) => {
    const r = validateLlmAnswer(value);
    expect(r.ok).toBe(false);
  });

  it('validates the full answer contract', () => {
    const full = { ...good, data: {}, sources: [{ service: 's', endpoint: 'GET /x', retrievedAt: 'now', recordIds: [] }], usage: { provider: 'local', model: 'm', promptTokens: 0, completionTokens: 0, costUsd: '0.000000' } };
    expect(validateAnswer(full).ok).toBe(true);
    expect(validateAnswer({ ...full, usage: { ...full.usage, costUsd: 0.1 } }).ok).toBe(false);
    expect(validateAnswer({ ...full, sources: [{ service: 's' }] }).ok).toBe(false);
  });
});
