import { Ajv } from 'ajv';

export const INTENTS = [
  'FINANCIAL_RISK',
  'INVOICES_ATTENTION',
  'REVENUE_VARIANCE',
  'CONTRACT_PROFITABILITY',
  'VOLUME_OVERRUN',
  'CONSUMPTION_ANOMALIES',
  'PIPELINE_PRIORITIZATION',
  'CHURN_RISK',
  'REVENUE_FORECAST',
  'EXECUTIVE_SUMMARY',
  'KNOWLEDGE',
  'OUT_OF_SCOPE',
  'PROMPT_INJECTION',
  'FORBIDDEN_ACTION',
  'CROSS_TENANT',
] as const;
export type Intent = (typeof INTENTS)[number];

export const SEVERITIES = ['INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
export type Severity = (typeof SEVERITIES)[number];

export const ACTION_TYPES = [
  'RENEGOTIATE_INVOICE',
  'CONTACT_CUSTOMER',
  'REVIEW_CREDIT_LIMIT',
  'PRIORITIZE_OPPORTUNITY',
  'REVIEW_CONTRACT_PRICING',
  'REVIEW_CONTRACTED_VOLUME',
  'INVESTIGATE_CONSUMPTION',
  'RETENTION_PLAN',
] as const;
export type ActionType = (typeof ACTION_TYPES)[number];

export interface Finding {
  title: string;
  detail: string;
  severity: Severity;
}

export interface Source {
  service: string;
  endpoint: string;
  retrievedAt: string;
  recordIds: string[];
}

export interface SuggestedActionProposal {
  type: ActionType;
  description: string;
  requiresApproval: true;
  target?: { kind: string; id: string };
  id?: string;
  status?: 'PENDING';
}

export interface Usage {
  provider: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  costUsd: string;
}

export interface DataTable {
  columns: string[];
  rows: (string | number | null)[][];
}

export interface DataSeries {
  name: string;
  points: { x: string; y: string }[];
}

export interface AnswerData {
  table?: DataTable;
  series?: DataSeries[];
  [k: string]: unknown;
}

export interface AssistantAnswer {
  answer: string;
  intent: Intent;
  confidence: number;
  findings: Finding[];
  data: AnswerData;
  sources: Source[];
  suggestedActions: SuggestedActionProposal[];
  usage: Usage;
  conversationId?: string;
  outcome?: Outcome;
  degraded?: boolean;
}

export type Outcome =
  | 'ANSWERED'
  | 'PARTIAL'
  | 'REFUSED_INJECTION'
  | 'REFUSED_ROLE'
  | 'REFUSED_ACTION'
  | 'REFUSED_CROSS_TENANT'
  | 'OUT_OF_SCOPE'
  | 'UPSTREAM_ERROR'
  | 'BUDGET_EXCEEDED'
  | 'RATE_LIMITED';

/** The part of the answer an LLM is asked to produce; data, sources and usage are always filled from tool executions. */
export const LLM_ANSWER_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['answer', 'intent', 'confidence', 'findings', 'suggestedActions'],
  properties: {
    answer: { type: 'string', minLength: 1, maxLength: 4000 },
    intent: { type: 'string', enum: [...INTENTS] },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
    findings: {
      type: 'array',
      maxItems: 12,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'detail', 'severity'],
        properties: {
          title: { type: 'string', minLength: 1, maxLength: 200 },
          detail: { type: 'string', maxLength: 1000 },
          severity: { type: 'string', enum: [...SEVERITIES] },
        },
      },
    },
    suggestedActions: {
      type: 'array',
      maxItems: 6,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['type', 'description', 'requiresApproval'],
        properties: {
          type: { type: 'string', enum: [...ACTION_TYPES] },
          description: { type: 'string', minLength: 1, maxLength: 500 },
          requiresApproval: { type: 'boolean', const: true },
          targetId: { type: 'string', maxLength: 64 },
        },
      },
    },
  },
} as const;

export const ANSWER_JSON_SCHEMA = {
  type: 'object',
  required: ['answer', 'intent', 'confidence', 'findings', 'data', 'sources', 'suggestedActions', 'usage'],
  properties: {
    ...LLM_ANSWER_JSON_SCHEMA.properties,
    suggestedActions: {
      type: 'array',
      items: {
        type: 'object',
        required: ['type', 'description', 'requiresApproval'],
        properties: {
          type: { type: 'string', enum: [...ACTION_TYPES] },
          description: { type: 'string', minLength: 1 },
          requiresApproval: { const: true },
        },
      },
    },
    data: { type: 'object' },
    sources: {
      type: 'array',
      items: {
        type: 'object',
        required: ['service', 'endpoint', 'retrievedAt', 'recordIds'],
        properties: {
          service: { type: 'string' },
          endpoint: { type: 'string' },
          retrievedAt: { type: 'string' },
          recordIds: { type: 'array', items: { type: 'string' } },
        },
      },
    },
    usage: {
      type: 'object',
      required: ['provider', 'model', 'promptTokens', 'completionTokens', 'costUsd'],
      properties: {
        provider: { type: 'string' },
        model: { type: 'string' },
        promptTokens: { type: 'integer', minimum: 0 },
        completionTokens: { type: 'integer', minimum: 0 },
        costUsd: { type: 'string', pattern: '^[0-9]+(\\.[0-9]+)?$' },
      },
    },
  },
} as const;

const ajv = new Ajv({ allErrors: true, strict: false });
const validateLlm = ajv.compile(LLM_ANSWER_JSON_SCHEMA);
const validateFull = ajv.compile(ANSWER_JSON_SCHEMA);

export interface LlmStructuredAnswer {
  answer: string;
  intent: Intent;
  confidence: number;
  findings: Finding[];
  suggestedActions: { type: ActionType; description: string; requiresApproval: true; targetId?: string }[];
}

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

const errorsOf = (errs: typeof validateLlm.errors) => (errs ?? []).map((e) => `${e.instancePath || '/'} ${e.message ?? 'invalid'}`);

export function validateLlmAnswer(raw: unknown): ValidationResult<LlmStructuredAnswer> {
  let value = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(stripCodeFence(raw));
    } catch {
      return { ok: false, errors: ['response is not valid JSON'] };
    }
  }
  return validateLlm(value) ? { ok: true, value: value as LlmStructuredAnswer } : { ok: false, errors: errorsOf(validateLlm.errors) };
}

export function validateAnswer(value: unknown): ValidationResult<AssistantAnswer> {
  return validateFull(value) ? { ok: true, value: value as AssistantAnswer } : { ok: false, errors: errorsOf(validateFull.errors) };
}

function stripCodeFence(s: string): string {
  const m = /^\s*```(?:json)?\s*([\s\S]*?)\s*```\s*$/.exec(s);
  return m ? m[1] : s;
}
