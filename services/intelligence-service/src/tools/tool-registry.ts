import { Inject, Injectable } from '@nestjs/common';
import { Ajv, type ValidateFunction } from 'ajv';
import { hasAnyRole, type Principal } from '../auth/principal.js';
import { sanitizeToolData, type SanitizeStats } from '../guardrails/injection.js';
import { KnowledgeBaseService } from '../knowledge/knowledge-base.service.js';
import { MetricsService } from '../observability/metrics.service.js';
import { buildDomainTools, KNOWLEDGE_ROLES } from './domain-tools.js';
import { DOWNSTREAM, type Downstream } from './downstream.js';
import { TOOL_NAMES, type ToolContext, type ToolDefinition, type ToolName, type ToolOutput } from './types.js';

export class ToolDeniedError extends Error {
  constructor(
    readonly tool: ToolName,
    readonly domain: string,
    readonly reason: 'role' | 'not-allowed' | 'upstream-forbidden',
  ) {
    super(`tool ${tool} denied (${reason})`);
  }
}

export class ToolArgumentError extends Error {}

@Injectable()
export class ToolRegistry {
  private readonly tools = new Map<ToolName, ToolDefinition<any, any>>();
  private readonly validators = new Map<ToolName, ValidateFunction>();

  constructor(
    @Inject(DOWNSTREAM) downstream: Downstream,
    private readonly knowledge: KnowledgeBaseService,
    private readonly metrics: MetricsService,
  ) {
    const ajv = new Ajv({ allErrors: true, strict: false, removeAdditional: false });
    const kb: ToolDefinition<{ query: string }, { hits: ReturnType<KnowledgeBaseService['search']> }> = {
      name: 'search_knowledge_base',
      description: "Searches the project's business-rule documentation (metric formulas, rules, architecture decisions) and returns cited excerpts.",
      parameters: { type: 'object', additionalProperties: false, required: ['query'], properties: { query: { type: 'string', minLength: 2, maxLength: 300 } } },
      allowedRoles: KNOWLEDGE_ROLES,
      domain: 'documentação de regras de negócio',
      run: async (_ctx, args) => {
        const hits = this.knowledge.search(args.query, 3);
        const at = new Date().toISOString();
        return {
          tool: 'search_knowledge_base',
          result: { hits },
          sources: hits.map((h) => ({ service: 'knowledge-base', endpoint: `${h.file}#${h.heading}`, retrievedAt: at, recordIds: [] })),
          warnings: hits.length ? [] : ['nenhum trecho relevante encontrado na documentação'],
        };
      },
    };
    for (const def of [...buildDomainTools(downstream), kb]) {
      if (!(TOOL_NAMES as readonly string[]).includes(def.name)) throw new Error(`tool ${def.name} is not in the allow-list`);
      this.tools.set(def.name, def);
      this.validators.set(def.name, ajv.compile(def.parameters));
    }
  }

  definition(name: ToolName): ToolDefinition<any, any> {
    const def = this.tools.get(name);
    if (!def) throw new ToolDeniedError(name, 'desconhecido', 'not-allowed');
    return def;
  }

  isAllowed(name: string, principal: Principal): name is ToolName {
    const def = this.tools.get(name as ToolName);
    return !!def && hasAnyRole(principal, def.allowedRoles);
  }

  allowedFor(principal: Principal): ToolDefinition<any, any>[] {
    return [...this.tools.values()].filter((t) => hasAnyRole(principal, t.allowedRoles));
  }

  /** Runs an allow-listed, read-only tool after role and argument checks; output is sanitized as untrusted data. */
  async execute(name: string, args: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutput & { sanitized: SanitizeStats }> {
    if (!(TOOL_NAMES as readonly string[]).includes(name)) {
      this.metrics.toolCalls.inc({ tool: 'unknown', result: 'not_allowed' });
      throw new ToolDeniedError(name as ToolName, 'desconhecido', 'not-allowed');
    }
    const def = this.definition(name as ToolName);
    if (!hasAnyRole(ctx.caller.principal, def.allowedRoles)) {
      this.metrics.toolCalls.inc({ tool: name, result: 'denied' });
      throw new ToolDeniedError(def.name, def.domain, 'role');
    }
    const validate = this.validators.get(def.name)!;
    if (!validate(args)) {
      this.metrics.toolCalls.inc({ tool: name, result: 'bad_args' });
      throw new ToolArgumentError(`${name}: ${(validate.errors ?? []).map((e) => `${e.instancePath} ${e.message}`).join('; ')}`);
    }
    try {
      const out = await def.run(ctx, args);
      const stats: SanitizeStats = { strings: 0, redacted: 0 };
      const result = sanitizeToolData(out.result, stats);
      if (stats.redacted) this.metrics.guardrailEvents.inc({ kind: 'tool_data_sanitized' }, stats.redacted);
      this.metrics.toolCalls.inc({ tool: name, result: 'ok' });
      return { ...out, result, sanitized: stats };
    } catch (e) {
      const status = (e as { status?: unknown }).status;
      if (status === 401 || status === 403) {
        this.metrics.toolCalls.inc({ tool: name, result: 'upstream_denied' });
        throw new ToolDeniedError(def.name, def.domain, 'upstream-forbidden');
      }
      this.metrics.toolCalls.inc({ tool: name, result: 'error' });
      throw e;
    }
  }
}
