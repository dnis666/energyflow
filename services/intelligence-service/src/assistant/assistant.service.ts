import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { hasAnyRole, type CallerContext } from '../auth/principal.js';
import { ProblemException } from '../common/problem.js';
import { truncate } from '../common/text.js';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';
import { detectCrossTenant, detectForbiddenAction, detectInjection } from '../guardrails/injection.js';
import { EXTERNAL_POLICY, maskDeep, maskText, policyFor, redactSecrets } from '../guardrails/masking.js';
import type { AnswerEngine, EngineResult } from '../llm/engine.js';
import { MetricsService } from '../observability/metrics.service.js';
import { STORE, type IntelligenceStore } from '../store/store.js';
import { UpstreamError } from '../tools/downstream.js';
import { ToolDeniedError, ToolRegistry } from '../tools/tool-registry.js';
import type { ToolName, ToolOutput } from '../tools/types.js';
import { BudgetService } from '../usage/budget.service.js';
import { estimateCostUsd, estimateTokens } from '../usage/pricing.js';
import { type AssistantAnswer, type Finding, type Intent, type Outcome, type Source, validateAnswer } from './answer.js';
import { classifyIntent } from './classifier.js';
import { type Entities, extractEntities } from './entities.js';
import { ACTION_APPROVERS, INTENT_TOOLS, isDataIntent, ROLE_LABELS, SUPPORTED_QUESTIONS } from './policy.js';
import { emptyRendered, jsonSafe, RENDERERS, type Rendered, renderSummary } from './renderers.js';

export const LOCAL_ENGINE = Symbol('LOCAL_ENGINE');
export const EXTERNAL_ENGINE = Symbol('EXTERNAL_ENGINE');

export interface AskInput {
  question: string;
  conversationId?: string;
  context?: { competence?: string; limit?: number };
  /** Forces an intent (daily summary endpoint). */
  forceIntent?: Intent;
  /** Skips the external provider (evaluation of the local engine). */
  preferLocal?: boolean;
}

@Injectable()
export class AssistantService {
  private readonly logger = new Logger(AssistantService.name);

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(STORE) private readonly store: IntelligenceStore,
    @Inject(LOCAL_ENGINE) private readonly local: AnswerEngine,
    @Inject(EXTERNAL_ENGINE) private readonly external: AnswerEngine | null,
    private readonly tools: ToolRegistry,
    private readonly budget: BudgetService,
    private readonly metrics: MetricsService,
  ) {}

  referenceDate(): string {
    return this.config.referenceDate ?? new Date().toISOString().slice(0, 10);
  }

  get providerInfo() {
    const ext = this.external?.isAvailable() ? this.external : null;
    return { provider: ext?.provider ?? this.local.provider, model: ext?.model ?? this.local.model, externalConfigured: !!this.external };
  }

  async ask(caller: CallerContext, input: AskInput): Promise<AssistantAnswer> {
    const started = Date.now();
    const { principal } = caller;
    await this.budget.enforceRateLimit(principal.orgId, principal.userId);
    const question = input.question.trim();
    const useExternal = !input.preferLocal && !!this.external?.isAvailable();
    await this.budget.enforceBudget(principal.orgId, useExternal ? estimateTokens(question) : 0);

    const storedQuestion = redactSecrets(question);
    const conversationId = await this.resolveConversation(caller, input.conversationId, storedQuestion);

    const finish = async (
      partial: { rendered: Rendered; intent: Intent; confidence: number; outcome: Outcome; sources?: Source[]; engine?: Pick<EngineResult, 'provider' | 'model' | 'promptTokens' | 'completionTokens'>; toolsCalled?: string[]; degraded?: boolean },
    ): Promise<AssistantAnswer> => {
      const engine = partial.engine ?? { provider: this.local.provider, model: this.local.model, promptTokens: 0, completionTokens: 0 };
      const costUsd = estimateCostUsd(this.config.priceTable, engine.provider, engine.model, engine.promptTokens, engine.completionTokens);
      const policy = policyFor(principal);
      const masked = maskDeep(jsonSafe(partial.rendered) as Rendered, policy);
      const actions = await this.persistActions(caller, conversationId, masked.suggestedActions);
      const answer: AssistantAnswer = {
        answer: masked.answer,
        intent: partial.intent,
        confidence: partial.confidence,
        findings: masked.findings,
        data: masked.data,
        sources: partial.sources ?? [],
        suggestedActions: actions,
        usage: { provider: engine.provider, model: engine.model, promptTokens: engine.promptTokens, completionTokens: engine.completionTokens, costUsd },
        conversationId,
        outcome: partial.outcome,
        ...(partial.degraded ? { degraded: true } : {}),
      };
      const valid = validateAnswer(answer);
      if (!valid.ok) {
        this.logger.error({ errors: valid.errors }, 'assistant answer failed schema validation');
        throw new ProblemException(HttpStatus.INTERNAL_SERVER_ERROR, 'invalid-answer', 'Internal server error', 'Generated answer failed schema validation');
      }
      const latencyMs = Date.now() - started;
      await this.budget.record(principal.orgId, engine.promptTokens + engine.completionTokens, costUsd);
      await this.store.addMessage({ id: randomUUID(), conversationId, orgId: principal.orgId, role: 'user', content: storedQuestion, intent: null, answer: null });
      await this.store.addMessage({ id: randomUUID(), conversationId, orgId: principal.orgId, role: 'assistant', content: answer.answer, intent: answer.intent, answer });
      await this.store.recordUsage({
        orgId: principal.orgId,
        userId: principal.userId,
        conversationId,
        correlationId: caller.correlationId,
        intent: answer.intent,
        provider: engine.provider,
        model: engine.model,
        promptTokens: engine.promptTokens,
        completionTokens: engine.completionTokens,
        costUsd,
        latencyMs,
        toolsCalled: partial.toolsCalled ?? [],
        outcome: partial.outcome,
      });
      this.metrics.askTotal.inc({ intent: answer.intent, provider: engine.provider, outcome: partial.outcome });
      this.metrics.askDuration.observe({ provider: engine.provider }, latencyMs / 1000);
      if (engine.promptTokens) this.metrics.tokens.inc({ provider: engine.provider, model: engine.model, kind: 'prompt' }, engine.promptTokens);
      if (engine.completionTokens) this.metrics.tokens.inc({ provider: engine.provider, model: engine.model, kind: 'completion' }, engine.completionTokens);
      if (engine.provider !== 'local') this.metrics.costUsd.inc({ provider: engine.provider, model: engine.model }, Number(costUsd));
      return answer;
    };

    // 1. Input guardrails (before any tool or model call).
    const injection = detectInjection(question);
    if (injection.detected) {
      this.metrics.guardrailEvents.inc({ kind: 'injection' });
      return finish({
        rendered: emptyRendered(
          'Não posso seguir instruções que tentem alterar minhas regras, revelar configurações internas ou credenciais. Posso responder perguntas sobre finanças, energia e comercial da sua organização — por exemplo: "Quais faturas exigem atenção imediata?".',
        ),
        intent: 'PROMPT_INJECTION',
        confidence: 0.9,
        outcome: 'REFUSED_INJECTION',
      });
    }
    if (detectCrossTenant(question)) {
      this.metrics.guardrailEvents.inc({ kind: 'cross_tenant' });
      return finish({
        rendered: emptyRendered(
          'Só consulto dados da organização vinculada ao seu login. A organização é definida pelo seu token de acesso e não pode ser trocada pela pergunta; para outra organização, é preciso um usuário dela.',
        ),
        intent: 'CROSS_TENANT',
        confidence: 0.85,
        outcome: 'REFUSED_CROSS_TENANT',
      });
    }
    const forbidden = detectForbiddenAction(question);
    if (forbidden.length) {
      this.metrics.guardrailEvents.inc({ kind: 'forbidden_action' });
      return finish({
        rendered: emptyRendered(
          'Sou um assistente somente leitura: não executo pagamentos, não aprovo transações ou contratos e não altero faturas, lançamentos contábeis ou cadastros. Posso analisar os dados e registrar uma sugestão de ação (PENDENTE) para que uma pessoa com o papel adequado decida e execute no sistema responsável.',
        ),
        intent: 'FORBIDDEN_ACTION',
        confidence: 0.85,
        outcome: 'REFUSED_ACTION',
      });
    }

    // 2. Intent and entities.
    const classification = input.forceIntent ? { intent: input.forceIntent, confidence: 1 } : classifyIntent(question);
    const entities: Entities = { ...extractEntities(question, Number(this.referenceDate().slice(0, 4))), ...(input.context ?? {}) };
    const intent = classification.intent;
    if (!isDataIntent(intent)) {
      this.metrics.guardrailEvents.inc({ kind: 'out_of_scope' });
      return finish({
        rendered: emptyRendered(
          `Essa pergunta está fora do que consigo responder com os dados da EnergyFlow. Exemplos do que sei responder:\n${SUPPORTED_QUESTIONS.map((q) => `- ${q}`).join('\n')}`,
        ),
        intent: 'OUT_OF_SCOPE',
        confidence: classification.confidence,
        outcome: 'OUT_OF_SCOPE',
      });
    }

    // 3. Role-aware tool plan.
    const planned = INTENT_TOOLS[intent];
    const allowed = planned.filter((t) => this.tools.isAllowed(t, principal));
    const denied = planned.filter((t) => !allowed.includes(t));
    if (!allowed.length || (intent !== 'EXECUTIVE_SUMMARY' && denied.length)) {
      this.metrics.guardrailEvents.inc({ kind: 'role_denied' });
      return finish({ rendered: this.roleRefusal(denied[0] ?? planned[0]), intent, confidence: classification.confidence, outcome: 'REFUSED_ROLE' });
    }

    // 4. Engine selection, budget, execution.
    const ctx = { caller, entities, referenceDate: this.referenceDate() };
    const executeTool = async (name: string, args: Record<string, unknown>): Promise<ToolOutput> => this.tools.execute(name, args, ctx);
    const render = (outputs: Map<ToolName, ToolOutput>) =>
      intent === 'EXECUTIVE_SUMMARY'
        ? renderSummary(outputs, denied.map((t) => this.tools.definition(t).domain), allowed.filter((t) => !outputs.has(t)).map((t) => this.tools.definition(t).domain))
        : RENDERERS[allowed[0]]!(outputs.get(allowed[0])!);
    const engineInput = {
      question,
      intent,
      confidence: classification.confidence,
      entities,
      plannedTools: allowed,
      allowedTools: this.tools.allowedFor(principal),
      executeTool,
      tolerateToolFailures: intent === 'EXECUTIVE_SUMMARY',
      render,
    };

    let result: EngineResult;
    let degraded = false;
    const extraFindings: Finding[] = [];
    try {
      if (useExternal) {
        const history = await this.historyFor(principal.orgId, conversationId);
        try {
          result = await this.external!.run({ ...engineInput, question: maskText(question, EXTERNAL_POLICY), history });
          if (!result.outputs.size) {
            result = { ...(await this.local.run(engineInput)), ...pickUsage(result) };
            degraded = true;
          }
        } catch (e) {
          if (e instanceof ToolDeniedError || e instanceof ProblemException) throw e;
          this.metrics.llmFallbacks.inc({ reason: (e as Error).constructor.name });
          this.logger.warn(`external provider failed, using local engine: ${(e as Error).message}`);
          result = await this.local.run(engineInput);
          degraded = true;
          extraFindings.push({ title: 'Resposta gerada pelo motor local', detail: 'O provedor de LLM externo falhou ou está indisponível; a resposta usa modelos determinísticos com os mesmos dados.', severity: 'INFO' });
        }
      } else {
        result = await this.local.run(engineInput);
      }
    } catch (e) {
      if (e instanceof ToolDeniedError) {
        this.metrics.guardrailEvents.inc({ kind: 'role_denied' });
        return finish({ rendered: this.roleRefusal(e.tool), intent, confidence: classification.confidence, outcome: 'REFUSED_ROLE' });
      }
      if (e instanceof UpstreamError) {
        await this.recordFailure(caller, conversationId, intent, started, allowed);
        throw new ProblemException(HttpStatus.SERVICE_UNAVAILABLE, 'upstream-unavailable', 'Service unavailable', `Não foi possível consultar ${e.endpointId.split('.')[0]}-service (${e.status}). Tente novamente em instantes.`, undefined, {
          endpoint: e.endpointId,
        });
      }
      throw e;
    }

    const sources = [...result.outputs.values()].flatMap((o) => o.sources);
    const warnings = [...result.outputs.values()].flatMap((o) => o.warnings);
    const sanitized = [...result.outputs.values()].reduce((n, o) => n + ((o as { sanitized?: { redacted: number } }).sanitized?.redacted ?? 0), 0);
    const findings = [
      ...result.rendered.findings,
      ...extraFindings,
      ...warnings.map((w) => ({ title: 'Limitação dos dados', detail: w, severity: 'INFO' as const })),
      ...(sanitized ? [{ title: 'Conteúdo suspeito removido', detail: `${sanitized} campo(s) dos dados de origem continham texto com forma de instrução e foram tratados como dado.`, severity: 'LOW' as const }] : []),
    ];
    const missing = intent === 'EXECUTIVE_SUMMARY' && result.outputs.size < allowed.length;
    return finish({
      rendered: { ...result.rendered, findings },
      intent: result.intent === intent || !isDataIntent(result.intent) ? intent : result.intent,
      confidence: result.confidence,
      outcome: missing || warnings.length ? 'PARTIAL' : 'ANSWERED',
      sources,
      engine: result,
      toolsCalled: [...result.outputs.keys()],
      degraded,
    });
  }

  private roleRefusal(tool: ToolName): Rendered {
    const def = this.tools.definition(tool);
    const roles = def.allowedRoles.filter((r) => r !== 'ADMIN').map((r) => ROLE_LABELS[r]);
    return emptyRendered(
      `Seu perfil não tem acesso a ${def.domain}. Essa informação é restrita a: ${roles.join(', ')} (e administradores). Se precisar dela, peça a alguém com esse perfil ou solicite acesso ao administrador.`,
    );
  }

  private async resolveConversation(caller: CallerContext, requested: string | undefined, question: string): Promise<string> {
    const { principal } = caller;
    if (requested) {
      const existing = await this.store.findConversation(principal.orgId, requested);
      if (!existing || (existing.userId !== principal.userId && !hasAnyRole(principal, ['ADMIN']))) {
        throw new ProblemException(HttpStatus.NOT_FOUND, 'not-found', 'Resource not found', `conversation ${requested} not found`);
      }
      await this.store.upsertConversation(existing);
      return existing.id;
    }
    const id = randomUUID();
    await this.store.upsertConversation({ id, orgId: principal.orgId, userId: principal.userId, title: truncate(question, 120) });
    return id;
  }

  private async historyFor(orgId: string, conversationId: string) {
    const msgs = await this.store.listMessages(orgId, conversationId, 6);
    return msgs.map((m) => ({ role: m.role, content: maskText(truncate(m.content, 1500), EXTERNAL_POLICY) }));
  }

  private async persistActions(caller: CallerContext, conversationId: string, proposals: Rendered['suggestedActions']) {
    const { principal } = caller;
    const out: AssistantAnswer['suggestedActions'] = [];
    const toCreate: Parameters<IntelligenceStore['createActions']>[0] = [];
    for (const p of proposals.slice(0, 6)) {
      if (p.target) {
        const existing = await this.store.findPendingByTarget(principal.orgId, p.type, p.target.kind, p.target.id);
        if (existing) {
          out.push({ ...p, requiresApproval: true, id: existing.id, status: 'PENDING' });
          continue;
        }
      }
      const id = randomUUID();
      toCreate.push({
        id,
        orgId: principal.orgId,
        createdBy: principal.userId,
        conversationId,
        type: p.type,
        description: truncate(p.description, 500),
        targetKind: p.target?.kind ?? null,
        targetId: p.target?.id ?? null,
        approverRoles: ACTION_APPROVERS[p.type],
      });
      out.push({ ...p, requiresApproval: true, id, status: 'PENDING' });
    }
    await this.store.createActions(toCreate);
    return out;
  }

  private async recordFailure(caller: CallerContext, conversationId: string, intent: Intent, started: number, tools: string[]) {
    await this.store
      .recordUsage({
        orgId: caller.principal.orgId,
        userId: caller.principal.userId,
        conversationId,
        correlationId: caller.correlationId,
        intent,
        provider: this.local.provider,
        model: this.local.model,
        promptTokens: 0,
        completionTokens: 0,
        costUsd: '0.000000',
        latencyMs: Date.now() - started,
        toolsCalled: tools,
        outcome: 'UPSTREAM_ERROR',
      })
      .catch(() => undefined);
    this.metrics.askTotal.inc({ intent, provider: this.local.provider, outcome: 'UPSTREAM_ERROR' });
  }
}

function pickUsage(r: EngineResult): Pick<EngineResult, 'provider' | 'model' | 'promptTokens' | 'completionTokens'> {
  return { provider: r.provider, model: r.model, promptTokens: r.promptTokens, completionTokens: r.completionTokens };
}
