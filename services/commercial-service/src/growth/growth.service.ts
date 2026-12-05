import { Inject, Injectable } from '@nestjs/common';
import type { Principal } from '../auth/principal.js';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';
import { Clock } from '../common/clock.js';
import { addCompetence, competenceOf, competenceRange, endOfMonth, isoDate, parseDate, startOfMonth } from '../common/dates.js';
import { dec, money, ratio } from '../common/decimal.js';
import { badRequest } from '../common/problem.js';
import type { PeriodQueryDto } from '../pipeline/pipeline.dto.js';
import { STAGE_PROBABILITY, type Stage } from '../pipeline/stages.js';
import { TenantPrisma } from '../prisma/tenant-prisma.service.js';
import { type CacheResult, TenantCacheService } from '../redis/cache.service.js';
import * as F from './formulas.js';

export interface Period {
  from: Date;
  to: Date;
}

export function resolvePeriod(q: PeriodQueryDto, now: Date): Period {
  const to = q.to ? new Date(`${q.to.slice(0, 10)}T23:59:59.999Z`) : new Date(endOfMonth(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1))).getTime() + 86_399_999);
  const from = q.from ? parseDate(q.from) : startOfMonth(new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth() - 11, 1)));
  if (from > to) throw badRequest('from must be before to');
  if (to.getTime() - from.getTime() > 5 * 366 * 86_400_000) throw badRequest('period cannot exceed 5 years');
  return { from, to };
}

@Injectable()
export class GrowthService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly tenant: TenantPrisma,
    private readonly cache: TenantCacheService,
    private readonly clock: Clock,
  ) {}

  async metrics(user: Principal, q: PeriodQueryDto): Promise<CacheResult<unknown>> {
    const now = this.clock.now();
    const period = resolvePeriod(q, now);
    const key = `metrics:${isoDate(period.from)}:${isoDate(period.to)}:${isoDate(now)}`;
    return this.cache.getOrCompute('growth', user.orgId, key, this.config.growthCacheTtlSeconds, () => this.compute(user.orgId, period, now));
  }

  async forecast(user: Principal, months: number): Promise<CacheResult<unknown>> {
    const now = this.clock.now();
    const key = `forecast:${months}:${isoDate(now)}`;
    return this.cache.getOrCompute('growth', user.orgId, key, this.config.growthCacheTtlSeconds, () => this.computeForecast(user.orgId, now, months));
  }

  private async computeForecast(orgId: string, now: Date, months: number) {
    const db = this.tenant.forOrg(orgId);
    const [contracts, opps] = await Promise.all([
      db.contractProjection.findMany({ where: { type: 'SALE', status: 'ACTIVE' }, select: { startDate: true, endDate: true, monthlyVolumeMwh: true, priceBrlMwh: true } }),
      db.opportunity.findMany({
        where: { stage: { notIn: ['CONTRACT_SIGNED', 'LOST'] } },
        select: { stage: true, monthlyVolumeMwh: true, proposedPriceBrlMwh: true, termMonths: true, startDate: true },
      }),
    ]);
    const rows = F.revenueForecast(now, months, contracts, opps as F.ForecastOpp[]);
    return {
      referenceDate: isoDate(now),
      months: rows.map((r) => ({ competence: r.competence, recurringBrl: money(r.recurring), pipelineWeightedBrl: money(r.pipelineWeighted), totalBrl: money(r.total) })),
      totalBrl: money(rows.reduce((s, r) => s.plus(r.total), dec(0))),
      assumptions: {
        recurring: 'active SALE contracts (projection) × monthly volume × price, inside contract validity',
        pipeline: 'open opportunities × stage probability, from startDate (or reference + 2 months) over termMonths (default 12)',
        stageProbabilityPct: STAGE_PROBABILITY,
      },
    };
  }

  private async compute(orgId: string, period: Period, now: Date) {
    const db = this.tenant.forOrg(orgId);
    const { from, to } = period;
    const periodComps = competenceRange(competenceOf(from), competenceOf(to));
    const endComp = [F.lastClosedCompetence(now), competenceOf(to)].sort()[0];
    const startComp = addCompetence(endComp, -12);

    const [leads, opps, customers, spend, invoices, forecast] = await Promise.all([
      db.lead.findMany({ where: { createdAt: { gte: from, lte: to } }, select: { createdAt: true, status: true } }),
      db.opportunity.findMany({ select: { stage: true, createdAt: true, closedAt: true, estimatedValueBrl: true, customerId: true } }),
      db.customer.findMany({ select: { id: true, createdAt: true, churnedAt: true } }),
      db.marketingSpend.findMany({ where: { competence: { in: periodComps } }, select: { amount: true } }),
      db.invoiceProjection.findMany({
        where: { status: { not: 'CANCELLED' }, OR: [{ competence: { in: periodComps } }, { competence: { in: [startComp, endComp] } }] },
        select: { customerId: true, competence: true, amount: true },
      }),
      this.computeForecast(orgId, now, 6),
    ]);

    const leadConv = F.leadConversion(leads, from, to);
    const win = F.winRate(opps as F.ClosedOpp[], from, to);
    const cycle = F.salesCycle(opps as F.ClosedOpp[], from, to);
    const pipe = F.pipelineValue(opps.filter((o) => o.stage !== 'CONTRACT_SIGNED' && o.stage !== 'LOST') as F.PipelineOpp[]);

    const firstWin = new Map<string, Date>();
    for (const o of opps) {
      if (o.stage !== 'CONTRACT_SIGNED' || !o.customerId || !o.closedAt) continue;
      const prev = firstWin.get(o.customerId);
      if (!prev || o.closedAt < prev) firstWin.set(o.customerId, o.closedAt);
    }
    const acquired = new Set<string>();
    for (const c of customers) if (c.createdAt >= from && c.createdAt <= to) acquired.add(c.id);
    for (const [id, at] of firstWin) if (at >= from && at <= to) acquired.add(id);
    const cac = F.cac(spend.map((s) => s.amount), acquired.size);

    const churn = F.churn(customers, from, to);
    const periodRevenue = invoices.filter((i) => periodComps.includes(i.competence));
    const arpa = F.arpa(periodRevenue);
    const margin = dec(this.config.grossMarginPct);
    const ltv = F.ltv(arpa.arpaMonthly, margin, churn.monthlyChurnRate);

    const byCustomer = (comp: string) => {
      const m = new Map<string, ReturnType<typeof dec>>();
      for (const i of invoices) if (i.competence === comp) m.set(i.customerId, (m.get(i.customerId) ?? dec(0)).plus(dec(i.amount)));
      return m;
    };
    const retention = F.revenueRetention(byCustomer(startComp), byCustomer(endComp));

    return {
      period: { from: isoDate(from), to: isoDate(to) },
      referenceDate: isoDate(now),
      generatedAt: new Date().toISOString(),
      leadConversion: { ...leadConv, conversionRate: ratio(leadConv.conversionRate), qualificationRate: ratio(leadConv.qualificationRate) },
      winRate: { ...win, winRate: ratio(win.winRate) },
      salesCycle: cycle,
      pipeline: {
        openOpportunities: pipe.openOpportunities,
        unweightedBrl: money(pipe.unweighted),
        weightedBrl: money(pipe.weighted),
        byStage: pipe.byStage.map((s) => ({ stage: s.stage as Stage, count: s.count, probabilityPct: s.probabilityPct, unweightedBrl: money(s.unweighted), weightedBrl: money(s.weighted) })),
      },
      cac: { marketingSpendBrl: money(cac.marketingSpend), newCustomers: cac.newCustomers, cacBrl: cac.cac ? money(cac.cac) : null },
      churn: { activeAtStart: churn.activeAtStart, churned: churn.churned, churnRate: ratio(churn.churnRate), monthlyChurnRate: ratio(churn.monthlyChurnRate, 6) },
      ltv: {
        arpaMonthlyBrl: arpa.arpaMonthly ? money(arpa.arpaMonthly) : null,
        billedCustomerMonths: arpa.customerMonths,
        grossMargin: ratio(margin),
        expectedLifetimeMonths: ltv.lifetimeMonths ? Number(ltv.lifetimeMonths.toFixed(1)) : null,
        ltvBrl: ltv.ltv ? money(ltv.ltv) : null,
        ltvToCac: ltv.ltv && cac.cac ? ratio(ltv.ltv.div(cac.cac), 2) : null,
      },
      revenueRetention: {
        startCompetence: startComp,
        endCompetence: endComp,
        cohortCustomers: retention.cohortCustomers,
        startRevenueBrl: money(retention.startRevenue),
        endRevenueBrl: money(retention.endRevenue),
        nrr: ratio(retention.nrr),
        grr: ratio(retention.grr),
      },
      revenueForecast: { months: forecast.months, totalBrl: forecast.totalBrl },
    };
  }
}
