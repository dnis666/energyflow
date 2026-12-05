import { Injectable } from '@nestjs/common';
import { AccessAuditService } from '../audit/access-audit.service.js';
import { maskEmail, maskPhone } from '../audit/masking.js';
import { canSeePersonalData, isOwnerScoped, type Principal, seesAllPipeline } from '../auth/principal.js';
import { Clock } from '../common/clock.js';
import { energyOrNull, moneyOrNull } from '../common/decimal.js';
import { newId } from '../common/ids.js';
import { pageRequest, toPage } from '../common/pagination.js';
import { conflict, forbidden, notFound, unprocessable } from '../common/problem.js';
import { createOpportunityRecord } from '../pipeline/opportunity-factory.js';
import { TenantPrisma } from '../prisma/tenant-prisma.service.js';
import { TenantCacheService } from '../redis/cache.service.js';
import type { Lead } from '../generated/prisma/client.js';
import { scoreLead } from './lead-scoring.js';
import type { CreateLeadDto, DisqualifyLeadDto, LeadQueryDto, QualifyLeadDto, UpdateLeadDto } from './leads.dto.js';
import { assertSalesRep, repNames } from './sales-reps.js';

export function toLeadView(l: Lead, unmasked: boolean, ownerName?: string) {
  return {
    id: l.id,
    companyName: l.companyName,
    cnpj: l.cnpj,
    contactName: l.contactName,
    email: unmasked ? l.email : maskEmail(l.email),
    phone: unmasked ? l.phone : maskPhone(l.phone),
    personalDataMasked: !unmasked,
    source: l.source,
    segment: l.segment,
    submarket: l.submarket,
    state: l.state,
    estimatedMonthlyMwh: energyOrNull(l.estimatedMonthlyMwh),
    currentDistributorBillBrl: moneyOrNull(l.currentDistributorBillBrl),
    status: l.status,
    score: l.score,
    ownerId: l.ownerId,
    ownerName: ownerName ?? null,
    createdAt: l.createdAt.toISOString(),
    updatedAt: l.updatedAt.toISOString(),
    qualifiedAt: l.qualifiedAt?.toISOString() ?? null,
    disqualifiedAt: l.disqualifiedAt?.toISOString() ?? null,
    disqualifiedReason: l.disqualifiedReason,
    convertedAt: l.convertedAt?.toISOString() ?? null,
    version: l.version,
  };
}

const scoreOf = (l: Partial<Lead> | CreateLeadDto) =>
  scoreLead({
    estimatedMonthlyMwh: l.estimatedMonthlyMwh?.toString(),
    currentDistributorBillBrl: l.currentDistributorBillBrl?.toString(),
    source: l.source,
    segment: l.segment,
    cnpj: l.cnpj,
    email: l.email,
    phone: l.phone,
  });

@Injectable()
export class LeadsService {
  constructor(
    private readonly tenant: TenantPrisma,
    private readonly audit: AccessAuditService,
    private readonly cache: TenantCacheService,
    private readonly clock: Clock,
  ) {}

  private scope(user: Principal) {
    return isOwnerScoped(user) ? { ownerId: user.userId } : {};
  }

  private async views(user: Principal, leads: Lead[]) {
    const db = this.tenant.forOrg(user.orgId);
    const names = await repNames(db, leads.map((l) => l.ownerId));
    const unmasked = canSeePersonalData(user);
    if (unmasked) {
      await this.audit.record(
        user,
        leads.filter((l) => l.email || l.phone).map((l) => ({ resourceType: 'LEAD' as const, resourceId: l.id, fields: ['email', 'phone'].filter((f) => l[f as 'email' | 'phone']) })),
      );
    }
    return leads.map((l) => toLeadView(l, unmasked, names.get(l.ownerId)));
  }

  async list(user: Principal, q: LeadQueryDto) {
    const req = pageRequest(q, ['createdAt', 'score', 'companyName', 'updatedAt', 'status'], 'createdAt,desc');
    const where: Record<string, unknown> = { ...this.scope(user) };
    if (q.status) where.status = q.status;
    if (q.ownerId && seesAllPipeline(user)) where.ownerId = q.ownerId;
    if (q.source) where.source = q.source;
    if (q.segment) where.segment = q.segment;
    if (q.submarket) where.submarket = q.submarket;
    if (q.q) where.OR = [{ companyName: { contains: q.q, mode: 'insensitive' } }, { contactName: { contains: q.q, mode: 'insensitive' } }, { cnpj: { contains: q.q } }];
    const db = this.tenant.forOrg(user.orgId);
    const [rows, total] = await Promise.all([db.lead.findMany({ where, skip: req.skip, take: req.take, orderBy: [req.orderBy, { id: 'asc' }] }), db.lead.count({ where })]);
    return toPage(await this.views(user, rows), total, req);
  }

  private async load(user: Principal, id: string): Promise<Lead> {
    const lead = await this.tenant.forOrg(user.orgId).lead.findFirst({ where: { id, ...this.scope(user) } });
    if (!lead) throw notFound('Lead', id);
    return lead;
  }

  async get(user: Principal, id: string) {
    const lead = await this.load(user, id);
    const [view] = await this.views(user, [lead]);
    return { ...view, scoreBreakdown: scoreOf(lead).breakdown };
  }

  async create(user: Principal, dto: CreateLeadDto) {
    const db = this.tenant.forOrg(user.orgId);
    let ownerId = user.userId;
    if (dto.ownerId && dto.ownerId !== user.userId) {
      if (!seesAllPipeline(user)) throw forbidden('Only managers can assign leads to other representatives');
      ownerId = dto.ownerId;
    }
    await assertSalesRep(db, ownerId);
    const lead = await db.lead.create({
      data: { ...dto, id: newId(), orgId: user.orgId, ownerId, status: 'NEW', score: scoreOf(dto).score, createdAt: this.clock.now() },
    });
    await this.cache.invalidate('growth', user.orgId);
    return (await this.views(user, [lead]))[0];
  }

  private async updateVersioned(user: Principal, lead: Lead, version: number, data: Record<string, unknown>) {
    if (lead.version !== version) throw conflict('version-conflict', `Lead was modified (current version ${lead.version})`, { currentVersion: lead.version });
    const db = this.tenant.forOrg(user.orgId);
    const res = await db.lead.updateMany({ where: { id: lead.id, version }, data: { ...data, version: { increment: 1 } } });
    if (res.count === 0) throw conflict('version-conflict', 'Lead was modified concurrently');
    await this.cache.invalidate('growth', user.orgId);
    return db.lead.findUniqueOrThrow({ where: { id: lead.id } });
  }

  async update(user: Principal, id: string, dto: UpdateLeadDto) {
    const lead = await this.load(user, id);
    const { version, ...changes } = dto;
    const merged = { ...lead, ...changes } as Lead;
    const updated = await this.updateVersioned(user, lead, version, { ...changes, score: scoreOf(merged).score });
    return (await this.views(user, [updated]))[0];
  }

  async qualify(user: Principal, id: string, dto: QualifyLeadDto) {
    const lead = await this.load(user, id);
    if (lead.status !== 'NEW') throw unprocessable('invalid-lead-status', `Only NEW leads can be qualified (status ${lead.status})`);
    const db = this.tenant.forOrg(user.orgId);
    const now = this.clock.now();
    const result = await db.$transaction(async (tx) => {
      const res = await tx.lead.updateMany({ where: { id, version: dto.version }, data: { status: 'QUALIFIED', qualifiedAt: now, version: { increment: 1 } } });
      if (res.count === 0) throw conflict('version-conflict', `Lead was modified (current version ${lead.version})`, { currentVersion: lead.version });
      let opportunityId: string | null = null;
      if (dto.createOpportunity !== false) {
        const opp = await createOpportunityRecord(tx, {
          orgId: user.orgId,
          title: `ACL ${lead.companyName}`,
          stage: 'QUALIFIED_LEAD',
          ownerId: lead.ownerId,
          changedBy: user.userId,
          leadId: lead.id,
          monthlyVolumeMwh: lead.estimatedMonthlyMwh?.toString() ?? null,
        });
        opportunityId = opp.id;
      }
      return { lead: await tx.lead.findUniqueOrThrow({ where: { id } }), opportunityId };
    });
    await this.cache.invalidate('growth', user.orgId);
    return { lead: (await this.views(user, [result.lead]))[0], opportunityId: result.opportunityId };
  }

  async disqualify(user: Principal, id: string, dto: DisqualifyLeadDto) {
    const lead = await this.load(user, id);
    if (lead.status === 'CONVERTED' || lead.status === 'DISQUALIFIED') throw unprocessable('invalid-lead-status', `Lead is already ${lead.status}`);
    const updated = await this.updateVersioned(user, lead, dto.version, { status: 'DISQUALIFIED', disqualifiedAt: this.clock.now(), disqualifiedReason: dto.reason });
    return (await this.views(user, [updated]))[0];
  }

  async reassign(user: Principal, id: string, ownerId: string) {
    const lead = await this.load(user, id);
    const db = this.tenant.forOrg(user.orgId);
    await assertSalesRep(db, ownerId);
    const updated = await this.updateVersioned(user, lead, lead.version, { ownerId });
    return (await this.views(user, [updated]))[0];
  }
}
