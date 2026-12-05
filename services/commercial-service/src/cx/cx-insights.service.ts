import { Injectable } from '@nestjs/common';
import type { Principal } from '../auth/principal.js';
import { Clock } from '../common/clock.js';
import { addDays, daysBetween, isoDate } from '../common/dates.js';
import { dec, energy, money } from '../common/decimal.js';
import { notFound, unprocessable } from '../common/problem.js';
import { createOpportunityRecord } from '../pipeline/opportunity-factory.js';
import { OPEN_STAGES } from '../pipeline/stages.js';
import { type TenantDb, TenantPrisma } from '../prisma/tenant-prisma.service.js';
import { TenantCacheService } from '../redis/cache.service.js';
import { churnRisk } from './churn-risk.js';
import type { ChurnRiskQueryDto, HealthQueryDto } from './cx.dto.js';
import { computeHealthScore, type HealthScore } from './health-score.js';
import { slaStatus } from './sla.js';

const DAY = 86_400_000;

interface CustomerHealth {
  customerId: string;
  legalName: string;
  accountManagerId: string | null;
  health: HealthScore;
  risk: ReturnType<typeof churnRisk>;
}

@Injectable()
export class CxInsightsService {
  constructor(
    private readonly tenant: TenantPrisma,
    private readonly cache: TenantCacheService,
    private readonly clock: Clock,
  ) {}

  /** Computes health score + churn risk for all non-churned customers (or one) in a handful of batched queries. */
  async evaluate(db: TenantDb, now: Date, customerId?: string): Promise<CustomerHealth[]> {
    const byCustomer = customerId ? { customerId } : {};
    const [customers, snapshots, surveys, tickets, lastActivity, contracts, openOpps] = await Promise.all([
      db.customer.findMany({ where: customerId ? { id: customerId } : { status: { not: 'CHURNED' } }, select: { id: true, legalName: true, accountManagerId: true } }),
      db.financialSnapshot.findMany({ where: byCustomer }),
      db.satisfactionSurvey.findMany({ where: { ...byCustomer, answeredAt: { gte: new Date(now.getTime() - 365 * DAY) } }, select: { customerId: true, type: true, score: true, answeredAt: true } }),
      db.supportTicket.findMany({ where: { ...byCustomer, openedAt: { gte: new Date(now.getTime() - 180 * DAY) } }, select: { customerId: true, openedAt: true, resolvedAt: true, slaHours: true } }),
      db.activity.groupBy({ by: ['customerId'], where: { ...byCustomer, customerId: customerId ?? { not: null }, occurredAt: { lte: now } }, _max: { occurredAt: true } }),
      db.contractProjection.findMany({ where: { ...byCustomer, type: 'SALE', status: 'ACTIVE', endDate: { gte: now } }, select: { customerId: true, endDate: true } }),
      db.opportunity.findMany({ where: { ...byCustomer, stage: { in: [...OPEN_STAGES] }, customerId: customerId ?? { not: null } }, select: { customerId: true } }),
    ]);
    const group = <T extends { customerId: string | null }>(rows: T[]) => {
      const m = new Map<string, T[]>();
      for (const r of rows) if (r.customerId) m.set(r.customerId, [...(m.get(r.customerId) ?? []), r]);
      return m;
    };
    const snap = new Map(snapshots.map((s) => [s.customerId, s]));
    const surveysBy = group(surveys);
    const ticketsBy = group(tickets);
    const lastBy = new Map(lastActivity.map((a) => [a.customerId as string, a._max.occurredAt]));
    const contractEnd = new Map<string, Date>();
    for (const c of contracts) if (c.customerId && (!contractEnd.has(c.customerId) || c.endDate < contractEnd.get(c.customerId)!)) contractEnd.set(c.customerId, c.endDate);
    const withOpp = new Set(openOpps.map((o) => o.customerId));

    return customers.map((c) => {
      const s = snap.get(c.id);
      const cs = surveysBy.get(c.id) ?? [];
      const ts = ticketsBy.get(c.id) ?? [];
      const last = lastBy.get(c.id) ?? null;
      const health = computeHealthScore({
        now,
        payment: s ? { onTimePaymentCount: s.onTimePaymentCount, latePaymentCount: s.latePaymentCount, overdueInvoiceCount: s.overdueInvoiceCount, lastFailedPaymentAt: s.lastFailedPaymentAt } : null,
        surveys: cs,
        tickets: ts,
        lastInteractionAt: last,
        consumptionDeviationPct: null,
      });
      const nps = cs.filter((x) => x.type === 'NPS').sort((a, b) => b.answeredAt.getTime() - a.answeredAt.getTime())[0];
      const end = contractEnd.get(c.id);
      const risk = churnRisk({
        overdueInvoiceCount: s?.overdueInvoiceCount ?? 0,
        overdueAmount: money(s?.overdueAmount ?? 0),
        onTimePaymentCount: s?.onTimePaymentCount ?? 0,
        latePaymentCount: s?.latePaymentCount ?? 0,
        recentFailedPayment: !!s?.lastFailedPaymentAt && now.getTime() - s.lastFailedPaymentAt.getTime() <= 90 * DAY,
        latestNps: nps?.score ?? null,
        slaBreaches180d: ts.filter((t) => slaStatus(t, now) === 'BREACHED').length,
        daysSinceLastInteraction: last ? Math.floor(daysBetween(last, now)) : null,
        daysToContractEnd: end ? Math.ceil(daysBetween(now, end)) : null,
        hasRenewalOpportunity: withOpp.has(c.id),
        healthScore: health.score,
      });
      return { customerId: c.id, legalName: c.legalName, accountManagerId: c.accountManagerId, health, risk };
    });
  }

  private async evaluated(user: Principal) {
    const now = this.clock.now();
    const r = await this.cache.getOrCompute('growth', user.orgId, `cx:evaluate:${isoDate(now)}`, 300, () => this.evaluate(this.tenant.forOrg(user.orgId), now));
    return r.value;
  }

  async healthScores(user: Principal, q: HealthQueryDto) {
    const evaluated = await this.evaluated(user);
    const all = evaluated.filter((c) => !q.band || c.health.band === q.band);
    const dir = (q.sort ?? 'score,asc').endsWith('desc') ? -1 : 1;
    all.sort((a, b) => dir * (a.health.score - b.health.score) || a.legalName.localeCompare(b.legalName));
    const page = q.page ?? 0;
    const size = q.size ?? 20;
    const summary = { HEALTHY: 0, ATTENTION: 0, AT_RISK: 0 };
    for (const c of evaluated) summary[c.health.band]++;
    return {
      items: all.slice(page * size, page * size + size).map((c) => ({ customerId: c.customerId, legalName: c.legalName, accountManagerId: c.accountManagerId, ...c.health })),
      page,
      size,
      total: all.length,
      summary,
    };
  }

  async customerHealth(user: Principal, customerId: string) {
    const db = this.tenant.forOrg(user.orgId);
    if (!(await db.customer.count({ where: { id: customerId } }))) throw notFound('Customer', customerId);
    const [c] = await this.evaluate(db, this.clock.now(), customerId);
    return { customerId, legalName: c.legalName, ...c.health, churnRisk: c.risk };
  }

  async churnRisk(user: Principal, q: ChurnRiskQueryDto) {
    const all = (await this.evaluated(user)).filter((c) => !q.level || c.risk.level === q.level);
    all.sort((a, b) => b.risk.score - a.risk.score || a.health.score - b.health.score);
    const page = q.page ?? 0;
    const size = q.size ?? 20;
    return {
      items: all.slice(page * size, page * size + size).map((c) => ({
        customerId: c.customerId,
        legalName: c.legalName,
        accountManagerId: c.accountManagerId,
        riskScore: c.risk.score,
        level: c.risk.level,
        healthScore: c.health.score,
        factors: c.risk.factors,
      })),
      page,
      size,
      total: all.length,
    };
  }

  async renewals(user: Principal, withinDays: number) {
    const db = this.tenant.forOrg(user.orgId);
    const now = this.clock.now();
    const until = addDays(now, withinDays);
    const contracts = await db.contractProjection.findMany({
      where: { type: 'SALE', status: 'ACTIVE', endDate: { gte: new Date(isoDate(now)), lte: until } },
      orderBy: { endDate: 'asc' },
    });
    const customerIds = [...new Set(contracts.map((c) => c.customerId).filter((x): x is string => !!x))];
    const [customers, opps] = await Promise.all([
      db.customer.findMany({ where: { id: { in: customerIds } }, select: { id: true, legalName: true, accountManagerId: true } }),
      db.opportunity.findMany({ where: { customerId: { in: customerIds }, stage: { in: [...OPEN_STAGES] } }, select: { id: true, customerId: true, stage: true, isRenewal: true } }),
    ]);
    const custMap = new Map(customers.map((c) => [c.id, c]));
    return contracts.map((k) => {
      const opp = opps.find((o) => o.customerId === k.customerId);
      return {
        contractId: k.id,
        code: k.code,
        customerId: k.customerId,
        legalName: k.customerId ? (custMap.get(k.customerId)?.legalName ?? k.counterpartyName) : k.counterpartyName,
        accountManagerId: k.customerId ? (custMap.get(k.customerId)?.accountManagerId ?? null) : null,
        endDate: isoDate(k.endDate),
        daysToExpire: Math.ceil(daysBetween(now, k.endDate)),
        monthlyVolumeMwh: energy(k.monthlyVolumeMwh),
        priceBrlMwh: money(k.priceBrlMwh),
        monthlyRevenueBrl: money(dec(k.monthlyVolumeMwh).mul(dec(k.priceBrlMwh))),
        renewalOpportunityId: opp?.id ?? null,
        renewalStage: opp?.stage ?? null,
      };
    });
  }

  async createRenewalOpportunity(user: Principal, contractId: string) {
    const db = this.tenant.forOrg(user.orgId);
    const k = await db.contractProjection.findUnique({ where: { id: contractId } });
    if (!k || !k.customerId) throw notFound('Contract', contractId);
    const existing = await db.opportunity.findFirst({ where: { customerId: k.customerId, isRenewal: true, stage: { in: [...OPEN_STAGES] } } });
    if (existing) throw unprocessable('renewal-exists', `Renewal opportunity ${existing.id} already open for this customer`);
    const customer = await db.customer.findUniqueOrThrow({ where: { id: k.customerId } });
    const ownerId = customer.accountManagerId ?? user.userId;
    const start = new Date(Date.UTC(k.endDate.getUTCFullYear(), k.endDate.getUTCMonth() + 1, 1));
    const opp = await db.$transaction((tx) =>
      createOpportunityRecord(tx, {
        orgId: user.orgId,
        title: `Renovação ${k.code} – ${customer.legalName}`,
        stage: 'QUALIFIED_LEAD',
        ownerId,
        changedBy: user.userId,
        customerId: customer.id,
        monthlyVolumeMwh: k.monthlyVolumeMwh.toString(),
        proposedPriceBrlMwh: k.priceBrlMwh.toString(),
        termMonths: k.termMonths ?? 12,
        startDate: start,
        isRenewal: true,
      }),
    );
    await this.cache.invalidate('growth', user.orgId);
    return { opportunityId: opp.id, stage: opp.stage, ownerId, startDate: isoDate(start) };
  }
}
