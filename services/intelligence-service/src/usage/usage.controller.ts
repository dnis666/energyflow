import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsOptional, Matches } from 'class-validator';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { Perm } from '../auth/permissions.js';
import type { Principal } from '../auth/principal.js';
import { Decimal } from '../common/decimal.js';
import { badRequest } from '../common/problem.js';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';
import { STORE, type IntelligenceStore, type UsageRecordRow } from '../store/store.js';
import { BudgetService } from './budget.service.js';

export class UsageQueryDto {
  /** Inclusive start date `YYYY-MM-DD` (default: 30 days ago) */
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/)
  from?: string;

  /** Inclusive end date `YYYY-MM-DD` (default: today) */
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/)
  to?: string;
}

interface Agg {
  requests: number;
  promptTokens: number;
  completionTokens: number;
  costUsd: string;
  avgLatencyMs: number;
}

function aggregate(rows: UsageRecordRow[], key: (r: UsageRecordRow) => string): Record<string, Agg> {
  const out: Record<string, { requests: number; promptTokens: number; completionTokens: number; cost: Decimal; latency: number }> = {};
  for (const r of rows) {
    const k = key(r);
    const a = (out[k] ??= { requests: 0, promptTokens: 0, completionTokens: 0, cost: new Decimal(0), latency: 0 });
    a.requests++;
    a.promptTokens += r.promptTokens;
    a.completionTokens += r.completionTokens;
    a.cost = a.cost.plus(r.costUsd);
    a.latency += r.latencyMs;
  }
  return Object.fromEntries(
    Object.entries(out).map(([k, a]) => [k, { requests: a.requests, promptTokens: a.promptTokens, completionTokens: a.completionTokens, costUsd: a.cost.toFixed(6), avgLatencyMs: Math.round(a.latency / a.requests) }]),
  );
}

@ApiTags('Usage')
@ApiBearerAuth()
@Controller('api/v1/intelligence/usage')
export class UsageController {
  constructor(
    @Inject(STORE) private readonly store: IntelligenceStore,
    private readonly budget: BudgetService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Get()
  @Roles(...Perm.USAGE_READ)
  @ApiOperation({ summary: 'AI usage and estimated cost of the caller organization, with today’s budget status' })
  async usage(@CurrentUser() user: Principal, @Query() q: UsageQueryDto) {
    const to = q.to ? new Date(`${q.to}T00:00:00Z`) : new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
    const from = q.from ? new Date(`${q.from}T00:00:00Z`) : new Date(to.getTime() - 30 * 86_400_000);
    if (from > to) throw badRequest('from must be before to');
    if (to.getTime() - from.getTime() > 366 * 86_400_000) throw badRequest('range must be at most 366 days');
    const rows = await this.store.listUsage(user.orgId, from, new Date(to.getTime() + 86_400_000));
    return {
      from: from.toISOString().slice(0, 10),
      to: to.toISOString().slice(0, 10),
      totals: aggregate(rows, () => 'all')['all'] ?? { requests: 0, promptTokens: 0, completionTokens: 0, costUsd: '0.000000', avgLatencyMs: 0 },
      byDay: aggregate(rows, (r) => r.createdAt.toISOString().slice(0, 10)),
      byIntent: aggregate(rows, (r) => r.intent),
      byModel: aggregate(rows, (r) => `${r.provider}/${r.model}`),
      byOutcome: aggregate(rows, (r) => r.outcome),
      byUser: aggregate(rows, (r) => r.userId),
      budgetToday: await this.budget.status(user.orgId),
      limits: { userRequestsPerMinute: this.config.userRateLimitPerMinute, dailyTokensPerOrg: this.config.budget.dailyTokensPerOrg, dailyCostUsdPerOrg: this.config.budget.dailyCostUsdPerOrg },
      priceTableUsdPer1MTokens: this.config.priceTable,
    };
  }
}
