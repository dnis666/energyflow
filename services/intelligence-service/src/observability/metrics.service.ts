import { Injectable } from '@nestjs/common';
import { collectDefaultMetrics, Counter, Histogram, Registry } from 'prom-client';

@Injectable()
export class MetricsService {
  readonly registry = new Registry();

  readonly httpDuration = new Histogram({
    name: 'http_server_request_duration_seconds',
    help: 'HTTP request duration',
    labelNames: ['method', 'route', 'status'] as const,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30],
    registers: [this.registry],
  });

  readonly askTotal = new Counter({
    name: 'intelligence_ask_total',
    help: 'Assistant requests by intent, provider and outcome',
    labelNames: ['intent', 'provider', 'outcome'] as const,
    registers: [this.registry],
  });

  readonly askDuration = new Histogram({
    name: 'intelligence_ask_duration_seconds',
    help: 'End-to-end assistant latency',
    labelNames: ['provider'] as const,
    buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 20, 40],
    registers: [this.registry],
  });

  readonly tokens = new Counter({
    name: 'intelligence_llm_tokens_total',
    help: 'LLM tokens consumed',
    labelNames: ['provider', 'model', 'kind'] as const,
    registers: [this.registry],
  });

  readonly costUsd = new Counter({
    name: 'intelligence_llm_cost_usd_total',
    help: 'Estimated LLM cost in USD (from the configured price table)',
    labelNames: ['provider', 'model'] as const,
    registers: [this.registry],
  });

  readonly toolCalls = new Counter({
    name: 'intelligence_tool_calls_total',
    help: 'Tool invocations by tool and result',
    labelNames: ['tool', 'result'] as const,
    registers: [this.registry],
  });

  readonly guardrailEvents = new Counter({
    name: 'intelligence_guardrail_events_total',
    help: 'Guardrail triggers (injection, role_denied, budget, rate_limit, tool_data_sanitized, out_of_scope)',
    labelNames: ['kind'] as const,
    registers: [this.registry],
  });

  readonly llmFallbacks = new Counter({
    name: 'intelligence_llm_fallback_total',
    help: 'Requests answered by the deterministic engine after an external provider failure',
    labelNames: ['reason'] as const,
    registers: [this.registry],
  });

  constructor() {
    this.registry.setDefaultLabels({ service: 'intelligence-service' });
    collectDefaultMetrics({ register: this.registry });
  }
}
