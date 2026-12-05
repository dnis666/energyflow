import { Injectable } from '@nestjs/common';
import type { Principal } from '../auth/principal.js';
import { Clock } from '../common/clock.js';
import { parseDate } from '../common/dates.js';
import { newId } from '../common/ids.js';
import { pageRequest, toPage } from '../common/pagination.js';
import { conflict, notFound, unprocessable } from '../common/problem.js';
import type { Onboarding, OnboardingStep, SupportTicket } from '../generated/prisma/client.js';
import { TenantPrisma } from '../prisma/tenant-prisma.service.js';
import { TenantCacheService } from '../redis/cache.service.js';
import type { CreateOnboardingDto, CreateSurveyDto, CreateTicketDto, OnboardingQueryDto, SatisfactionQueryDto, SurveyQueryDto, TicketQueryDto, UpdateStepDto, UpdateTicketDto } from './cx.dto.js';
import { createOnboarding, onboardingStatusFromSteps } from './onboarding-steps.js';
import { SLA_HOURS_BY_PRIORITY, slaDueAt, slaStatus } from './sla.js';

const CLOSED = ['RESOLVED', 'CLOSED'];

export function satisfactionSummary(rows: { type: string; score: number }[]) {
  const nps = rows.filter((r) => r.type === 'NPS');
  const csat = rows.filter((r) => r.type === 'CSAT');
  const promoters = nps.filter((r) => r.score >= 9).length;
  const detractors = nps.filter((r) => r.score <= 6).length;
  return {
    nps: {
      responses: nps.length,
      promoters,
      passives: nps.length - promoters - detractors,
      detractors,
      score: nps.length ? Math.round((100 * (promoters - detractors)) / nps.length) : null,
    },
    csat: {
      responses: csat.length,
      averageScore: csat.length ? Number((csat.reduce((s, r) => s + r.score, 0) / csat.length).toFixed(2)) : null,
      satisfiedPct: csat.length ? Number(((100 * csat.filter((r) => r.score >= 8).length) / csat.length).toFixed(1)) : null,
    },
  };
}

@Injectable()
export class CxOperationsService {
  constructor(
    private readonly tenant: TenantPrisma,
    private readonly cache: TenantCacheService,
    private readonly clock: Clock,
  ) {}

  private ticketView(t: SupportTicket, now: Date) {
    return {
      id: t.id,
      customerId: t.customerId,
      subject: t.subject,
      description: t.description,
      category: t.category,
      priority: t.priority,
      status: t.status,
      slaHours: t.slaHours,
      assigneeId: t.assigneeId,
      openedAt: t.openedAt.toISOString(),
      resolvedAt: t.resolvedAt?.toISOString() ?? null,
      slaDueAt: slaDueAt(t).toISOString(),
      slaStatus: slaStatus(t, now),
      version: t.version,
    };
  }

  private async assertCustomer(orgId: string, customerId: string) {
    if (!(await this.tenant.forOrg(orgId).customer.count({ where: { id: customerId } }))) {
      throw unprocessable('unknown-customer', `Customer ${customerId} not found`, [{ field: 'customerId', message: 'unknown customer' }]);
    }
  }

  async tickets(user: Principal, q: TicketQueryDto) {
    const req = pageRequest(q, ['openedAt', 'priority', 'status'], 'openedAt,desc');
    const where: Record<string, unknown> = {};
    for (const k of ['status', 'priority', 'customerId'] as const) if (q[k]) where[k] = q[k];
    const db = this.tenant.forOrg(user.orgId);
    const now = this.clock.now();
    if (q.sla) {
      const rows = await db.supportTicket.findMany({ where, orderBy: [req.orderBy, { id: 'asc' }] });
      const filtered = rows.map((t) => this.ticketView(t, now)).filter((t) => t.slaStatus === q.sla);
      return toPage(filtered.slice(req.skip, req.skip + req.take), filtered.length, req);
    }
    const [rows, total] = await Promise.all([db.supportTicket.findMany({ where, skip: req.skip, take: req.take, orderBy: [req.orderBy, { id: 'asc' }] }), db.supportTicket.count({ where })]);
    return toPage(rows.map((t) => this.ticketView(t, now)), total, req);
  }

  async slaSummary(user: Principal) {
    const now = this.clock.now();
    const open = await this.tenant.forOrg(user.orgId).supportTicket.findMany({ where: { status: { notIn: CLOSED } } });
    const counts = { BREACHED: 0, AT_RISK: 0, ON_TRACK: 0 } as Record<string, number>;
    const byPriority: Record<string, Record<string, number>> = {};
    for (const t of open) {
      const s = slaStatus(t, now);
      counts[s] = (counts[s] ?? 0) + 1;
      byPriority[t.priority] ??= { BREACHED: 0, AT_RISK: 0, ON_TRACK: 0 };
      byPriority[t.priority][s]++;
    }
    return { openTickets: open.length, breached: counts.BREACHED, atRisk: counts.AT_RISK, onTrack: counts.ON_TRACK, byPriority, slaHoursByPriority: SLA_HOURS_BY_PRIORITY, generatedAt: now.toISOString() };
  }

  async createTicket(user: Principal, dto: CreateTicketDto) {
    await this.assertCustomer(user.orgId, dto.customerId);
    const t = await this.tenant.forOrg(user.orgId).supportTicket.create({
      data: { ...dto, id: newId(), orgId: user.orgId, status: 'OPEN', slaHours: SLA_HOURS_BY_PRIORITY[dto.priority], openedAt: this.clock.now() },
    });
    await this.cache.invalidate('growth', user.orgId);
    return this.ticketView(t, this.clock.now());
  }

  async updateTicket(user: Principal, id: string, dto: UpdateTicketDto) {
    const db = this.tenant.forOrg(user.orgId);
    const t = await db.supportTicket.findUnique({ where: { id } });
    if (!t) throw notFound('Ticket', id);
    if (t.version !== dto.version) throw conflict('version-conflict', `Ticket was modified (current version ${t.version})`, { currentVersion: t.version });
    const { version, ...changes } = dto;
    const data: Record<string, unknown> = { ...changes, version: { increment: 1 } };
    if (dto.priority) data.slaHours = SLA_HOURS_BY_PRIORITY[dto.priority];
    if (dto.status && CLOSED.includes(dto.status) && !t.resolvedAt) data.resolvedAt = this.clock.now();
    if (dto.status && !CLOSED.includes(dto.status)) data.resolvedAt = null;
    const res = await db.supportTicket.updateMany({ where: { id, version }, data });
    if (!res.count) throw conflict('version-conflict', 'Ticket was modified concurrently');
    await this.cache.invalidate('growth', user.orgId);
    return this.ticketView(await db.supportTicket.findUniqueOrThrow({ where: { id } }), this.clock.now());
  }

  async surveys(user: Principal, q: SurveyQueryDto) {
    const req = pageRequest(q, ['answeredAt', 'score'], 'answeredAt,desc');
    const where: Record<string, unknown> = {};
    if (q.customerId) where.customerId = q.customerId;
    if (q.type) where.type = q.type;
    const db = this.tenant.forOrg(user.orgId);
    const [rows, total] = await Promise.all([db.satisfactionSurvey.findMany({ where, skip: req.skip, take: req.take, orderBy: [req.orderBy, { id: 'asc' }] }), db.satisfactionSurvey.count({ where })]);
    return toPage(rows.map((s) => ({ ...s, orgId: undefined, answeredAt: s.answeredAt.toISOString() })), total, req);
  }

  async createSurvey(user: Principal, dto: CreateSurveyDto) {
    await this.assertCustomer(user.orgId, dto.customerId);
    const s = await this.tenant.forOrg(user.orgId).satisfactionSurvey.create({
      data: { ...dto, id: newId(), orgId: user.orgId, answeredAt: dto.answeredAt ? new Date(dto.answeredAt) : this.clock.now() },
    });
    await this.cache.invalidate('growth', user.orgId);
    return { ...s, orgId: undefined, answeredAt: s.answeredAt.toISOString() };
  }

  async satisfaction(user: Principal, q: SatisfactionQueryDto) {
    const now = this.clock.now();
    const to = q.to ? new Date(`${q.to.slice(0, 10)}T23:59:59.999Z`) : now;
    const from = q.from ? parseDate(q.from) : new Date(to.getTime() - 365 * 86_400_000);
    const rows = await this.tenant.forOrg(user.orgId).satisfactionSurvey.findMany({ where: { answeredAt: { gte: from, lte: to } }, select: { type: true, score: true, answeredAt: true } });
    const monthly = new Map<string, { type: string; score: number }[]>();
    for (const r of rows) {
      const k = r.answeredAt.toISOString().slice(0, 7);
      monthly.set(k, [...(monthly.get(k) ?? []), r]);
    }
    return {
      from: from.toISOString().slice(0, 10),
      to: to.toISOString().slice(0, 10),
      ...satisfactionSummary(rows),
      monthly: [...monthly.entries()].sort().map(([competence, list]) => ({ competence, ...satisfactionSummary(list) })),
    };
  }

  private onboardingView(o: Onboarding & { steps: OnboardingStep[] }, legalName?: string) {
    const steps = [...o.steps].sort((a, b) => a.sequence - b.sequence);
    const done = steps.filter((s) => s.status === 'DONE' || s.status === 'SKIPPED').length;
    return {
      id: o.id,
      customerId: o.customerId,
      legalName: legalName ?? null,
      contractId: o.contractId,
      status: o.status,
      startedAt: o.startedAt.toISOString(),
      completedAt: o.completedAt?.toISOString() ?? null,
      progressPct: steps.length ? Math.round((100 * done) / steps.length) : 0,
      steps: steps.map((s) => ({ code: s.code, sequence: s.sequence, status: s.status, completedAt: s.completedAt?.toISOString() ?? null, completedBy: s.completedBy })),
    };
  }

  async onboardings(user: Principal, q: OnboardingQueryDto) {
    const req = pageRequest(q, ['startedAt', 'completedAt', 'status'], 'startedAt,desc');
    const where: Record<string, unknown> = {};
    if (q.status) where.status = q.status;
    if (q.customerId) where.customerId = q.customerId;
    const db = this.tenant.forOrg(user.orgId);
    const [rows, total] = await Promise.all([
      db.onboarding.findMany({ where, skip: req.skip, take: req.take, orderBy: [req.orderBy, { id: 'asc' }], include: { steps: true } }),
      db.onboarding.count({ where }),
    ]);
    const customers = await db.customer.findMany({ where: { id: { in: rows.map((r) => r.customerId) } }, select: { id: true, legalName: true } });
    const names = new Map(customers.map((c) => [c.id, c.legalName]));
    return toPage(rows.map((o) => this.onboardingView(o, names.get(o.customerId))), total, req);
  }

  async onboarding(user: Principal, id: string) {
    const db = this.tenant.forOrg(user.orgId);
    const o = await db.onboarding.findUnique({ where: { id }, include: { steps: true } });
    if (!o) throw notFound('Onboarding', id);
    const c = await db.customer.findUnique({ where: { id: o.customerId }, select: { legalName: true } });
    return this.onboardingView(o, c?.legalName);
  }

  async createOnboarding(user: Principal, dto: CreateOnboardingDto) {
    await this.assertCustomer(user.orgId, dto.customerId);
    const db = this.tenant.forOrg(user.orgId);
    const open = await db.onboarding.findFirst({ where: { customerId: dto.customerId, status: { not: 'COMPLETED' } } });
    if (open) throw unprocessable('onboarding-in-progress', `Customer already has onboarding ${open.id} in progress`);
    const id = await db.$transaction((tx) => createOnboarding(tx, user.orgId, dto.customerId, dto.contractId ?? null, this.clock.now()));
    return this.onboarding(user, id);
  }

  async updateStep(user: Principal, id: string, code: string, dto: UpdateStepDto) {
    const db = this.tenant.forOrg(user.orgId);
    const o = await db.onboarding.findUnique({ where: { id }, include: { steps: true } });
    if (!o) throw notFound('Onboarding', id);
    const step = o.steps.find((s) => s.code === code);
    if (!step) throw notFound('Onboarding step', code);
    const now = this.clock.now();
    await db.$transaction(async (tx) => {
      const finished = dto.status === 'DONE' || dto.status === 'SKIPPED';
      await tx.onboardingStep.update({ where: { id: step.id }, data: { status: dto.status, completedAt: finished ? now : null, completedBy: finished ? user.userId : null } });
      const steps = o.steps.map((s) => (s.id === step.id ? { ...s, status: dto.status } : s));
      const status = onboardingStatusFromSteps(steps);
      await tx.onboarding.update({ where: { id }, data: { status, completedAt: status === 'COMPLETED' ? now : null } });
    });
    return this.onboarding(user, id);
  }
}
