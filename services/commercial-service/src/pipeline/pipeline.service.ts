import { Injectable } from '@nestjs/common';
import { isOwnerScoped, type Principal, seesAllPipeline } from '../auth/principal.js';
import { Clock } from '../common/clock.js';
import { daysBetween, isoDate, parseDate } from '../common/dates.js';
import { dec, energy, energyOrNull, money, moneyOrNull, ZERO } from '../common/decimal.js';
import { newId } from '../common/ids.js';
import { pageRequest, toPage } from '../common/pagination.js';
import { conflict, forbidden, notFound, unprocessable } from '../common/problem.js';
import { assertSalesRep, repNames } from '../crm/sales-reps.js';
import type { Opportunity } from '../generated/prisma/client.js';
import { writeOutbox } from '../messaging/outbox.js';
import { OPPORTUNITY_WON_EVENT } from '../messaging/topics.js';
import { MetricsService } from '../observability/metrics.service.js';
import { type TenantDb, TenantPrisma, type TenantTx } from '../prisma/tenant-prisma.service.js';
import { TenantCacheService } from '../redis/cache.service.js';
import { LockService } from '../redis/lock.service.js';
import { createOpportunityRecord, estimatedValue } from './opportunity-factory.js';
import type { BoardQueryDto, CreateOpportunityDto, MoveOpportunityDto, OpportunityQueryDto, PeriodQueryDto, UpdateOpportunityDto } from './pipeline.dto.js';
import { OPEN_STAGES, type Stage, STAGE_PROBABILITY, STAGES } from './stages.js';
import { type ProposalValues, validateTransition } from './transitions.js';

const SUBMARKETS = ['SE', 'S', 'NE', 'N'];

export interface OpportunityNames {
  owners: Map<string, string>;
  companies: Map<string, string>;
}

export function toOpportunityView(o: Opportunity, names?: OpportunityNames, now = new Date(), stageSince?: Date) {
  return {
    id: o.id,
    title: o.title,
    stage: o.stage,
    position: o.position,
    probabilityPct: STAGE_PROBABILITY[o.stage],
    leadId: o.leadId,
    customerId: o.customerId,
    contractId: o.contractId,
    companyName: names?.companies.get(o.id) ?? null,
    ownerId: o.ownerId,
    ownerName: names?.owners.get(o.ownerId) ?? null,
    monthlyVolumeMwh: energyOrNull(o.monthlyVolumeMwh),
    proposedPriceBrlMwh: moneyOrNull(o.proposedPriceBrlMwh),
    termMonths: o.termMonths,
    startDate: o.startDate ? isoDate(o.startDate) : null,
    estimatedValueBrl: money(o.estimatedValueBrl),
    weightedValueBrl: money(dec(o.estimatedValueBrl).mul(STAGE_PROBABILITY[o.stage]).div(100)),
    isRenewal: o.isRenewal,
    lostReason: o.lostReason,
    createdAt: o.createdAt.toISOString(),
    updatedAt: o.updatedAt.toISOString(),
    closedAt: o.closedAt?.toISOString() ?? null,
    daysInStage: stageSince ? Math.max(0, Math.floor(daysBetween(stageSince, now))) : null,
    version: o.version,
  };
}

@Injectable()
export class PipelineService {
  constructor(
    private readonly tenant: TenantPrisma,
    private readonly locks: LockService,
    private readonly cache: TenantCacheService,
    private readonly metrics: MetricsService,
    private readonly clock: Clock,
  ) {}

  private scope(user: Principal) {
    return isOwnerScoped(user) ? { ownerId: user.userId } : {};
  }

  private async names(db: TenantDb, opps: Opportunity[]): Promise<OpportunityNames> {
    const leadIds = [...new Set(opps.map((o) => o.leadId).filter((x): x is string => !!x))];
    const customerIds = [...new Set(opps.map((o) => o.customerId).filter((x): x is string => !!x))];
    const [owners, leads, customers] = await Promise.all([
      repNames(db, opps.map((o) => o.ownerId)),
      leadIds.length ? db.lead.findMany({ where: { id: { in: leadIds } }, select: { id: true, companyName: true } }) : [],
      customerIds.length ? db.customer.findMany({ where: { id: { in: customerIds } }, select: { id: true, legalName: true } }) : [],
    ]);
    const leadMap = new Map(leads.map((l) => [l.id, l.companyName]));
    const custMap = new Map(customers.map((c) => [c.id, c.legalName]));
    const companies = new Map<string, string>();
    for (const o of opps) {
      const name = (o.customerId && custMap.get(o.customerId)) || (o.leadId && leadMap.get(o.leadId));
      if (name) companies.set(o.id, name);
    }
    return { owners, companies };
  }

  private async stageSince(db: TenantDb, ids: string[]): Promise<Map<string, Date>> {
    if (!ids.length) return new Map();
    const rows = await db.opportunityStageHistory.groupBy({ by: ['opportunityId'], where: { opportunityId: { in: ids } }, _max: { changedAt: true } });
    return new Map(rows.map((r) => [r.opportunityId, r._max.changedAt as Date]));
  }

  async board(user: Principal, q: BoardQueryDto) {
    const db = this.tenant.forOrg(user.orgId);
    const limit = q.limitPerStage ?? 100;
    const where: Record<string, unknown> = { ...this.scope(user) };
    if (q.ownerId && seesAllPipeline(user)) where.ownerId = q.ownerId;
    if (q.q) where.title = { contains: q.q, mode: 'insensitive' };
    const [aggregates, cards] = await Promise.all([
      db.opportunity.groupBy({ by: ['stage'], where, _count: { _all: true }, _sum: { estimatedValueBrl: true } }),
      Promise.all(STAGES.map((stage) => db.opportunity.findMany({ where: { ...where, stage }, orderBy: [{ position: 'asc' }, { updatedAt: 'desc' }], take: limit }))),
    ]);
    const all = cards.flat();
    const [names, since] = await Promise.all([this.names(db, all), this.stageSince(db, all.map((o) => o.id))]);
    const now = this.clock.now();
    const columns = STAGES.map((stage, i) => {
      const agg = aggregates.find((a) => a.stage === stage);
      const total = dec(agg?._sum.estimatedValueBrl ?? 0);
      const count = agg?._count._all ?? 0;
      return {
        stage,
        probabilityPct: STAGE_PROBABILITY[stage],
        count,
        totalValueBrl: money(total),
        weightedValueBrl: money(total.mul(STAGE_PROBABILITY[stage]).div(100)),
        hasMore: count > cards[i].length,
        cards: cards[i].map((o) => toOpportunityView(o, names, now, since.get(o.id))),
      };
    });
    const open = columns.filter((c) => OPEN_STAGES.includes(c.stage));
    return {
      columns,
      totals: {
        openCount: open.reduce((s, c) => s + c.count, 0),
        openValueBrl: money(open.reduce((s, c) => s.plus(dec(c.totalValueBrl)), ZERO)),
        weightedOpenValueBrl: money(open.reduce((s, c) => s.plus(dec(c.weightedValueBrl)), ZERO)),
      },
      generatedAt: now.toISOString(),
    };
  }

  async list(user: Principal, q: OpportunityQueryDto) {
    const req = pageRequest(q, ['createdAt', 'updatedAt', 'estimatedValueBrl', 'closedAt', 'title', 'position'], 'updatedAt,desc');
    const where: Record<string, unknown> = { ...this.scope(user) };
    if (q.stage) where.stage = q.stage;
    if (q.ownerId && seesAllPipeline(user)) where.ownerId = q.ownerId;
    if (q.customerId) where.customerId = q.customerId;
    if (q.q) where.title = { contains: q.q, mode: 'insensitive' };
    const db = this.tenant.forOrg(user.orgId);
    const [rows, total] = await Promise.all([db.opportunity.findMany({ where, skip: req.skip, take: req.take, orderBy: [req.orderBy, { id: 'asc' }] }), db.opportunity.count({ where })]);
    const names = await this.names(db, rows);
    return toPage(rows.map((o) => toOpportunityView(o, names, this.clock.now())), total, req);
  }

  private async load(db: TenantDb | TenantTx, user: Principal, id: string): Promise<Opportunity> {
    const o = await db.opportunity.findFirst({ where: { id, ...this.scope(user) } });
    if (!o) throw notFound('Opportunity', id);
    return o;
  }

  async view(user: Principal, id: string) {
    const db = this.tenant.forOrg(user.orgId);
    const o = await this.load(db, user, id);
    const [names, history] = await Promise.all([this.names(db, [o]), this.historyRows(db, id)]);
    const last = history[history.length - 1];
    return { ...toOpportunityView(o, names, this.clock.now(), last ? new Date(last.changedAt) : undefined), history };
  }

  private async historyRows(db: TenantDb, id: string) {
    const rows = await db.opportunityStageHistory.findMany({ where: { opportunityId: id }, orderBy: { changedAt: 'asc' } });
    const names = await repNames(db, rows.map((r) => r.changedBy));
    return rows.map((r, i) => ({
      id: r.id,
      fromStage: r.fromStage,
      toStage: r.toStage,
      changedAt: r.changedAt.toISOString(),
      changedBy: r.changedBy,
      changedByName: r.changedBy ? (names.get(r.changedBy) ?? null) : null,
      reason: r.reason,
      daysInPreviousStage: i > 0 ? Number(daysBetween(rows[i - 1].changedAt, r.changedAt).toFixed(1)) : null,
    }));
  }

  async history(user: Principal, id: string) {
    const db = this.tenant.forOrg(user.orgId);
    await this.load(db, user, id);
    return this.historyRows(db, id);
  }

  async create(user: Principal, dto: CreateOpportunityDto) {
    const db = this.tenant.forOrg(user.orgId);
    let ownerId = user.userId;
    if (dto.ownerId && dto.ownerId !== user.userId) {
      if (!seesAllPipeline(user)) throw forbidden('Only managers can assign opportunities to other representatives');
      ownerId = dto.ownerId;
    }
    await assertSalesRep(db, ownerId);
    if (dto.leadId && !(await db.lead.count({ where: { id: dto.leadId, ...this.scope(user) } }))) {
      throw unprocessable('unknown-lead', 'Lead not found', [{ field: 'leadId', message: 'not found' }]);
    }
    if (dto.customerId && !(await db.customer.count({ where: { id: dto.customerId } }))) {
      throw unprocessable('unknown-customer', 'Customer not found', [{ field: 'customerId', message: 'not found' }]);
    }
    const created = await db.$transaction((tx) =>
      createOpportunityRecord(tx, {
        orgId: user.orgId,
        title: dto.title,
        stage: dto.stage ?? 'NEW_LEAD',
        ownerId,
        changedBy: user.userId,
        leadId: dto.leadId,
        customerId: dto.customerId,
        monthlyVolumeMwh: dto.monthlyVolumeMwh,
        proposedPriceBrlMwh: dto.proposedPriceBrlMwh,
        termMonths: dto.termMonths,
        startDate: dto.startDate ? parseDate(dto.startDate) : null,
      }),
    );
    await this.cache.invalidate('growth', user.orgId);
    return this.view(user, created.id);
  }

  async update(user: Principal, id: string, dto: UpdateOpportunityDto) {
    const db = this.tenant.forOrg(user.orgId);
    const o = await this.load(db, user, id);
    if (o.version !== dto.version) throw conflict('version-conflict', `Opportunity was modified (current version ${o.version})`, { currentVersion: o.version });
    if (dto.customerId && !(await db.customer.count({ where: { id: dto.customerId } }))) {
      throw unprocessable('unknown-customer', 'Customer not found', [{ field: 'customerId', message: 'not found' }]);
    }
    const merged = this.mergeProposal(o, dto);
    const res = await db.opportunity.updateMany({
      where: { id, version: dto.version },
      data: {
        ...(dto.title ? { title: dto.title } : {}),
        ...(dto.customerId ? { customerId: dto.customerId } : {}),
        ...this.proposalData(merged),
        version: { increment: 1 },
      },
    });
    if (!res.count) throw conflict('version-conflict', 'Opportunity was modified concurrently');
    await this.cache.invalidate('growth', user.orgId);
    return this.view(user, id);
  }

  async reassign(user: Principal, id: string, ownerId: string) {
    const db = this.tenant.forOrg(user.orgId);
    const o = await this.load(db, user, id);
    await assertSalesRep(db, ownerId);
    await db.opportunity.update({ where: { id }, data: { ownerId, version: { increment: 1 } } });
    await db.activity.create({
      data: { id: newId(), orgId: user.orgId, type: 'NOTE', subject: 'Oportunidade reatribuída', description: `${o.ownerId} → ${ownerId}`, opportunityId: id, customerId: o.customerId, leadId: o.leadId, ownerId: user.userId, occurredAt: this.clock.now() },
    });
    return this.view(user, id);
  }

  private mergeProposal(o: Opportunity, p: ProposalValues = {}): Required<ProposalValues> {
    return {
      monthlyVolumeMwh: p.monthlyVolumeMwh ?? o.monthlyVolumeMwh?.toString() ?? null,
      proposedPriceBrlMwh: p.proposedPriceBrlMwh ?? o.proposedPriceBrlMwh?.toString() ?? null,
      termMonths: p.termMonths ?? o.termMonths ?? null,
      startDate: p.startDate ?? (o.startDate ? isoDate(o.startDate) : null),
    };
  }

  private proposalData(p: Required<ProposalValues>) {
    return {
      monthlyVolumeMwh: p.monthlyVolumeMwh,
      proposedPriceBrlMwh: p.proposedPriceBrlMwh,
      termMonths: p.termMonths,
      startDate: p.startDate ? parseDate(p.startDate) : null,
      estimatedValueBrl: estimatedValue(p.monthlyVolumeMwh, p.proposedPriceBrlMwh, p.termMonths),
    };
  }

  /**
   * Drag-and-drop move. Serialised per card by a Redis lock (fail-fast → 409) and guarded by
   * optimistic versioning in the UPDATE itself, so a stale client can never overwrite a newer state.
   */
  async move(user: Principal, id: string, dto: MoveOpportunityDto) {
    const release = await this.locks.tryAcquire(`opportunity:${user.orgId}:${id}`, 10_000);
    if (!release) {
      this.metrics.stageMoves.inc({ to_stage: dto.toStage, result: 'locked' });
      throw conflict('concurrent-modification', 'Another move of this opportunity is in progress');
    }
    try {
      const db = this.tenant.forOrg(user.orgId);
      const o = await this.load(db, user, id);
      if (o.version !== dto.version) {
        this.metrics.stageMoves.inc({ to_stage: dto.toStage, result: 'stale' });
        throw conflict('version-conflict', `Opportunity was modified (current version ${o.version})`, { currentVersion: o.version });
      }
      const proposal = this.mergeProposal(o, dto.proposal);
      const check = validateTransition({ from: o.stage, to: dto.toStage, roles: user.roles, lostReason: dto.lostReason, proposal });
      if (!check.ok) {
        this.metrics.stageMoves.inc({ to_stage: dto.toStage, result: 'rejected' });
        throw unprocessable(check.code, check.message, check.fields?.map((f) => ({ field: f, message: 'required' })));
      }
      const now = this.clock.now();
      await db.$transaction(async (tx) => {
        await this.reposition(tx, o, dto.toStage, dto.position);
        const stageChanged = o.stage !== dto.toStage;
        const data: Record<string, unknown> = { stage: dto.toStage, version: { increment: 1 } };
        if (dto.proposal) Object.assign(data, this.proposalData(proposal));
        if (check.kind === 'LOSE') Object.assign(data, { closedAt: now, lostReason: dto.lostReason });
        if (check.kind === 'WIN') Object.assign(data, { closedAt: now, lostReason: null, ...this.proposalData(proposal) });
        if (check.kind === 'REOPEN') Object.assign(data, { closedAt: null, lostReason: null });
        const res = await tx.opportunity.updateMany({ where: { id, version: dto.version }, data });
        if (!res.count) throw conflict('version-conflict', 'Opportunity was modified concurrently');
        if (stageChanged) {
          await tx.opportunityStageHistory.create({
            data: { id: newId(), orgId: user.orgId, opportunityId: id, fromStage: o.stage, toStage: dto.toStage, changedAt: now, changedBy: user.userId, reason: dto.lostReason ?? (check.kind === 'REOPEN' ? 'REOPENED' : null) },
          });
        }
        if (check.kind === 'WIN') await this.win(tx, user, { ...o, ...this.proposalData(proposal) } as unknown as Opportunity, proposal, now);
      });
      this.metrics.stageMoves.inc({ to_stage: dto.toStage, result: 'ok' });
      await this.cache.invalidate('growth', user.orgId);
      return this.view(user, id);
    } finally {
      await release();
    }
  }

  /** Re-sequences the source and target columns so positions stay dense (0..n-1). */
  private async reposition(tx: TenantTx, o: Opportunity, toStage: Stage, requested: number) {
    if (o.stage === toStage) {
      const count = await tx.opportunity.count({ where: { stage: toStage } });
      const target = Math.min(requested, count - 1);
      if (target > o.position) {
        await tx.opportunity.updateMany({ where: { stage: toStage, position: { gt: o.position, lte: target }, id: { not: o.id } }, data: { position: { decrement: 1 } } });
      } else if (target < o.position) {
        await tx.opportunity.updateMany({ where: { stage: toStage, position: { gte: target, lt: o.position }, id: { not: o.id } }, data: { position: { increment: 1 } } });
      }
      await tx.opportunity.update({ where: { id: o.id }, data: { position: target } });
      return;
    }
    await tx.opportunity.updateMany({ where: { stage: o.stage, position: { gt: o.position } }, data: { position: { decrement: 1 } } });
    const count = await tx.opportunity.count({ where: { stage: toStage } });
    const target = Math.min(requested, count);
    await tx.opportunity.updateMany({ where: { stage: toStage, position: { gte: target } }, data: { position: { increment: 1 } } });
    await tx.opportunity.update({ where: { id: o.id }, data: { position: target } });
  }

  /** CONTRACT_SIGNED: link or create the customer, convert the lead and emit commercial.opportunity.won.v1 via the outbox. */
  private async win(tx: TenantTx, user: Principal, o: Opportunity, proposal: Required<ProposalValues>, now: Date) {
    let customer = o.customerId ? await tx.customer.findUnique({ where: { id: o.customerId } }) : null;
    const lead = o.leadId ? await tx.lead.findUnique({ where: { id: o.leadId } }) : null;
    if (!customer && lead?.cnpj) customer = await tx.customer.findFirst({ where: { cnpj: lead.cnpj } });
    if (!customer) {
      if (!lead?.cnpj) throw unprocessable('customer-required', 'Opportunity needs a customer, or a lead with CNPJ, to be signed', [{ field: 'customerId', message: 'required' }]);
      customer = await tx.customer.create({
        data: {
          id: newId(),
          orgId: user.orgId,
          legalName: lead.companyName,
          tradeName: lead.companyName,
          cnpj: lead.cnpj,
          segment: lead.segment ?? 'NAO_INFORMADO',
          size: 'NAO_INFORMADO',
          state: lead.state ?? '--',
          submarket: lead.submarket ?? 'SE',
          status: 'ACTIVE',
          accountManagerId: o.ownerId,
          createdAt: now,
        },
      });
    }
    await tx.opportunity.update({ where: { id: o.id }, data: { customerId: customer.id } });
    if (lead && lead.status !== 'CONVERTED') {
      await tx.lead.update({ where: { id: lead.id }, data: { status: 'CONVERTED', convertedAt: now, version: { increment: 1 } } });
    }
    await writeOutbox(tx, {
      orgId: user.orgId,
      aggregateType: 'Opportunity',
      aggregateId: o.id,
      eventType: OPPORTUNITY_WON_EVENT,
      payload: {
        opportunityId: o.id,
        customer: {
          id: customer.id,
          legalName: customer.legalName,
          cnpj: customer.cnpj,
          segment: customer.segment,
          submarket: SUBMARKETS.includes(customer.submarket) ? customer.submarket : 'SE',
        },
        monthlyVolumeMwh: energy(proposal.monthlyVolumeMwh),
        proposedPriceBrlMwh: money(proposal.proposedPriceBrlMwh),
        termMonths: proposal.termMonths,
        startDate: proposal.startDate,
        ownerId: o.ownerId,
      },
    });
  }

  /** Stage funnel for opportunities created in the period (from stage history). */
  async conversion(user: Principal, q: PeriodQueryDto) {
    const db = this.tenant.forOrg(user.orgId);
    const now = this.clock.now();
    const to = q.to ? new Date(`${q.to.slice(0, 10)}T23:59:59.999Z`) : now;
    const from = q.from ? parseDate(q.from) : new Date(Date.UTC(to.getUTCFullYear() - 1, to.getUTCMonth(), to.getUTCDate()));
    const opps = await db.opportunity.findMany({ where: { ...this.scope(user), createdAt: { gte: from, lte: to } }, select: { id: true, stage: true } });
    const history = opps.length
      ? await db.opportunityStageHistory.findMany({ where: { opportunityId: { in: opps.map((o) => o.id) } }, orderBy: { changedAt: 'asc' }, select: { opportunityId: true, toStage: true, changedAt: true } })
      : [];
    const reached = new Map<Stage, Set<string>>(STAGES.map((s) => [s, new Set<string>()]));
    const durations = new Map<Stage, number[]>(STAGES.map((s) => [s, []]));
    const byOpp = new Map<string, { toStage: Stage; changedAt: Date }[]>();
    for (const h of history) {
      reached.get(h.toStage)!.add(h.opportunityId);
      const list = byOpp.get(h.opportunityId) ?? [];
      list.push(h);
      byOpp.set(h.opportunityId, list);
    }
    for (const list of byOpp.values()) {
      for (let i = 1; i < list.length; i++) durations.get(list[i - 1].toStage)!.push(daysBetween(list[i - 1].changedAt, list[i].changedAt));
    }
    // An opportunity that reached a later open stage implicitly passed the earlier ones.
    for (const o of opps) {
      const stagesHit = OPEN_STAGES.filter((s) => reached.get(s)!.has(o.id) || (o.stage !== 'LOST' && STAGES.indexOf(o.stage) >= STAGES.indexOf(s)));
      const deepest = Math.max(...stagesHit.map((s) => OPEN_STAGES.indexOf(s)), -1);
      for (let i = 0; i <= deepest; i++) reached.get(OPEN_STAGES[i])!.add(o.id);
    }
    const funnel = [...OPEN_STAGES, 'CONTRACT_SIGNED' as Stage].map((stage, i, arr) => {
      const count = reached.get(stage)!.size;
      const next = arr[i + 1];
      const nextCount = next ? reached.get(next)!.size : null;
      const d = durations.get(stage)!;
      return {
        stage,
        reached: count,
        conversionToNextPct: next && count ? Number(((100 * (nextCount ?? 0)) / count).toFixed(1)) : null,
        averageDaysInStage: d.length ? Number((d.reduce((a, b) => a + b, 0) / d.length).toFixed(1)) : null,
      };
    });
    const won = opps.filter((o) => o.stage === 'CONTRACT_SIGNED').length;
    const lost = opps.filter((o) => o.stage === 'LOST').length;
    return {
      from: isoDate(from),
      to: isoDate(to),
      opportunities: opps.length,
      won,
      lost,
      open: opps.length - won - lost,
      winRatePct: won + lost ? Number(((100 * won) / (won + lost)).toFixed(1)) : null,
      funnel,
    };
  }
}
