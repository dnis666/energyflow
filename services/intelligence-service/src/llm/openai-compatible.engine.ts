import { Logger } from '@nestjs/common';
import { LLM_ANSWER_JSON_SCHEMA, type LlmStructuredAnswer, validateLlmAnswer } from '../assistant/answer.js';
import { jsonSafe } from '../assistant/renderers.js';
import type { AppConfig } from '../config/app-config.js';
import { EXTERNAL_POLICY, maskDeep } from '../guardrails/masking.js';
import type { ToolName, ToolOutput } from '../tools/types.js';
import type { AnswerEngine, EngineInput, EngineResult } from './engine.js';
import { SYSTEM_PROMPT, toolDataEnvelope, userTurn } from './prompts.js';
import { CircuitBreaker, RetryableError, withRetry } from './resilience.js';

interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
}

interface ChatResponse {
  choices: { message: ChatMessage; finish_reason: string }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

export class LlmProtocolError extends Error {}

/** Adapter for any OpenAI-compatible `/chat/completions` endpoint (OpenAI, Azure OpenAI, vLLM, Ollama, LiteLLM...). */
export class OpenAiCompatibleEngine implements AnswerEngine {
  readonly provider = 'openai-compatible';
  private readonly logger = new Logger(OpenAiCompatibleEngine.name);
  readonly breaker: CircuitBreaker;

  constructor(
    private readonly cfg: AppConfig['llm'],
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.breaker = new CircuitBreaker(cfg.breakerFailureThreshold, cfg.breakerResetMs);
  }

  get model(): string {
    return this.cfg.model;
  }

  isAvailable(): boolean {
    return !!(this.cfg.baseUrl && this.cfg.apiKey) && this.breaker.state !== 'OPEN';
  }

  async run(input: EngineInput): Promise<EngineResult> {
    const outputs = new Map<ToolName, ToolOutput>();
    const tools = input.allowedTools.map((t) => ({ type: 'function' as const, function: { name: t.name, description: t.description, parameters: t.parameters } }));
    const messages: ChatMessage[] = [
      { role: 'system', content: SYSTEM_PROMPT },
      ...(input.history ?? []).slice(-6).map((h) => ({ role: h.role, content: h.content })),
      { role: 'user', content: userTurn(input.question, input.intent, input.plannedTools) },
    ];
    let promptTokens = 0;
    let completionTokens = 0;

    for (let round = 0; round <= this.cfg.maxToolRounds; round++) {
      const final = round === this.cfg.maxToolRounds;
      const res = await this.call({
        model: this.cfg.model,
        messages,
        temperature: 0,
        ...(final || !tools.length
          ? { response_format: { type: 'json_schema', json_schema: { name: 'assistant_answer', strict: true, schema: LLM_ANSWER_JSON_SCHEMA } } }
          : { tools, tool_choice: 'auto', parallel_tool_calls: false }),
      });
      promptTokens += res.usage?.prompt_tokens ?? 0;
      completionTokens += res.usage?.completion_tokens ?? 0;
      const msg = res.choices?.[0]?.message;
      if (!msg) throw new LlmProtocolError('empty completion');

      if (msg.tool_calls?.length) {
        messages.push({ role: 'assistant', content: msg.content ?? null, tool_calls: msg.tool_calls });
        for (const call of msg.tool_calls) {
          let content: string;
          try {
            const args = call.function.arguments ? (JSON.parse(call.function.arguments) as Record<string, unknown>) : {};
            const out = await input.executeTool(call.function.name, args);
            outputs.set(out.tool, out);
            content = JSON.stringify(maskDeep(jsonSafe({ result: out.result, warnings: out.warnings }), EXTERNAL_POLICY));
          } catch (e) {
            content = JSON.stringify({ error: (e as Error).name === 'ToolDeniedError' ? 'tool not permitted for this user' : 'tool failed', detail: (e as Error).message.slice(0, 200) });
          }
          messages.push({ role: 'tool', tool_call_id: call.id, content: toolDataEnvelope(content.slice(0, 24_000)) });
        }
        continue;
      }

      let parsed = validateLlmAnswer(msg.content ?? '');
      if (!parsed.ok && !final) {
        messages.push({ role: 'assistant', content: msg.content ?? '' });
        messages.push({ role: 'user', content: `A resposta não segue o schema (${parsed.errors.slice(0, 3).join('; ')}). Responda apenas com o JSON válido.` });
        const repair = await this.call({
          model: this.cfg.model,
          messages,
          temperature: 0,
          response_format: { type: 'json_schema', json_schema: { name: 'assistant_answer', strict: true, schema: LLM_ANSWER_JSON_SCHEMA } },
        });
        promptTokens += repair.usage?.prompt_tokens ?? 0;
        completionTokens += repair.usage?.completion_tokens ?? 0;
        parsed = validateLlmAnswer(repair.choices?.[0]?.message?.content ?? '');
      }
      if (!parsed.ok) throw new LlmProtocolError(`invalid structured output: ${parsed.errors.join('; ')}`);
      return this.toResult(parsed.value, input, outputs, promptTokens, completionTokens);
    }
    throw new LlmProtocolError('tool round limit reached without a final answer');
  }

  private toResult(a: LlmStructuredAnswer, input: EngineInput, outputs: Map<ToolName, ToolOutput>, promptTokens: number, completionTokens: number): EngineResult {
    const grounded = input.render(outputs);
    const knownIds = new Set([...outputs.values()].flatMap((o) => o.sources.flatMap((s) => s.recordIds)));
    const targetKind = (type: string) =>
      ({ RENEGOTIATE_INVOICE: 'invoice', PRIORITIZE_OPPORTUNITY: 'opportunity', REVIEW_CONTRACT_PRICING: 'contract', REVIEW_CONTRACTED_VOLUME: 'contract', INVESTIGATE_CONSUMPTION: 'contract' })[type] ?? 'customer';
    return {
      rendered: {
        answer: a.answer,
        findings: a.findings,
        data: grounded.data,
        suggestedActions: a.suggestedActions.map((s) => ({
          type: s.type,
          description: s.description,
          requiresApproval: true as const,
          ...(s.targetId && knownIds.has(s.targetId) ? { target: { kind: targetKind(s.type), id: s.targetId } } : {}),
        })),
      },
      intent: a.intent,
      confidence: a.confidence,
      provider: this.provider,
      model: this.cfg.model,
      promptTokens,
      completionTokens,
      outputs,
    };
  }

  private async call(body: Record<string, unknown>): Promise<ChatResponse> {
    return this.breaker.exec(() =>
      withRetry(
        async () => {
          let res: Response;
          try {
            res = await this.fetchImpl(`${this.cfg.baseUrl}/chat/completions`, {
              method: 'POST',
              headers: { authorization: `Bearer ${this.cfg.apiKey}`, 'content-type': 'application/json' },
              body: JSON.stringify(body),
              signal: AbortSignal.timeout(this.cfg.timeoutMs),
            });
          } catch (e) {
            throw new RetryableError(`llm transport: ${(e as Error).name}`);
          }
          if (res.status === 429 || res.status >= 500) {
            const ra = Number(res.headers.get('retry-after'));
            await res.body?.cancel().catch(() => undefined);
            throw new RetryableError(`llm HTTP ${res.status}`, Number.isFinite(ra) && ra > 0 ? ra * 1000 : undefined);
          }
          if (!res.ok) {
            await res.body?.cancel().catch(() => undefined);
            throw new LlmProtocolError(`llm HTTP ${res.status}`);
          }
          return (await res.json()) as ChatResponse;
        },
        { retries: this.cfg.maxRetries },
      ),
    ).catch((e) => {
      this.logger.warn(`llm call failed: ${(e as Error).message}`);
      throw e;
    });
  }
}
