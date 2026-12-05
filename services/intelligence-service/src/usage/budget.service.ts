import { Inject, Injectable } from '@nestjs/common';
import { Decimal } from '../common/decimal.js';
import { tooManyRequests } from '../common/problem.js';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';
import { COUNTERS, type CounterStore } from './counters.js';

const DAY_TTL = 2 * 86_400;

export interface BudgetStatus {
  date: string;
  tokensUsed: number;
  tokensLimit: number;
  costUsdUsed: string;
  costUsdLimit: string;
  exhausted: boolean;
}

@Injectable()
export class BudgetService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(COUNTERS) private readonly counters: CounterStore,
  ) {}

  now: () => Date = () => new Date();

  private day(): string {
    return this.now().toISOString().slice(0, 10);
  }

  private keys(orgId: string) {
    const d = this.day();
    return { tokens: `ai:budget:${orgId}:${d}:tokens`, cost: `ai:budget:${orgId}:${d}:cost_micro_usd` };
  }

  private secondsToMidnightUtc(): number {
    const n = this.now();
    const next = Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate() + 1);
    return Math.max(1, Math.ceil((next - n.getTime()) / 1000));
  }

  /** Per-user sliding-minute rate limit. */
  async enforceRateLimit(orgId: string, userId: string): Promise<void> {
    const n = this.now();
    const bucket = Math.floor(n.getTime() / 60_000);
    const count = await this.counters.incrBy(`ai:rl:${orgId}:${userId}:${bucket}`, 1, 120);
    if (count > this.config.userRateLimitPerMinute) {
      const retry = 60 - n.getUTCSeconds();
      throw tooManyRequests('rate-limited', `Limite de ${this.config.userRateLimitPerMinute} perguntas por minuto por usuário atingido. Tente novamente em ${retry}s.`, retry, {
        limitPerMinute: this.config.userRateLimitPerMinute,
      });
    }
  }

  async status(orgId: string): Promise<BudgetStatus> {
    const k = this.keys(orgId);
    const [tokens, micro] = await Promise.all([this.counters.get(k.tokens), this.counters.get(k.cost)]);
    const cost = new Decimal(micro).div(1_000_000);
    return {
      date: this.day(),
      tokensUsed: tokens,
      tokensLimit: this.config.budget.dailyTokensPerOrg,
      costUsdUsed: cost.toFixed(6),
      costUsdLimit: new Decimal(this.config.budget.dailyCostUsdPerOrg).toFixed(6),
      exhausted: tokens >= this.config.budget.dailyTokensPerOrg || cost.gte(this.config.budget.dailyCostUsdPerOrg),
    };
  }

  /** Refuses when the org's daily token or cost budget is spent, or when the estimate would cross the token budget. */
  async enforceBudget(orgId: string, estimatedTokens: number): Promise<void> {
    const s = await this.status(orgId);
    if (s.exhausted || (estimatedTokens > 0 && s.tokensUsed + estimatedTokens > s.tokensLimit)) {
      const retry = this.secondsToMidnightUtc();
      throw tooManyRequests(
        'ai-budget-exceeded',
        `O orçamento diário de IA da organização foi atingido (${s.tokensUsed}/${s.tokensLimit} tokens, US$ ${s.costUsdUsed}/${s.costUsdLimit}). O limite é renovado à 00:00 UTC; um administrador pode ajustar AI_DAILY_TOKENS_PER_ORG / AI_DAILY_COST_USD_PER_ORG.`,
        retry,
        { budget: s },
      );
    }
  }

  async record(orgId: string, tokens: number, costUsd: string): Promise<void> {
    if (tokens <= 0 && new Decimal(costUsd).isZero()) return;
    const k = this.keys(orgId);
    await Promise.all([
      this.counters.incrBy(k.tokens, tokens, DAY_TTL),
      this.counters.incrBy(k.cost, new Decimal(costUsd).times(1_000_000).toDecimalPlaces(0, Decimal.ROUND_CEIL).toNumber(), DAY_TTL),
    ]);
  }
}
