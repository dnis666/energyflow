import { Injectable } from '@nestjs/common';
import { AccessAuditService } from '../audit/access-audit.service.js';
import { applyMask } from '../audit/masking.js';
import { canSeePersonalData, type Principal } from '../auth/principal.js';
import { Clock } from '../common/clock.js';
import { isoDate } from '../common/dates.js';
import { dec, energy, money, moneyOrNull, ZERO } from '../common/decimal.js';
import { newId } from '../common/ids.js';
import { pageRequest, toPage } from '../common/pagination.js';
import { conflict, notFound, unprocessable } from '../common/problem.js';
import type { Contact, Customer } from '../generated/prisma/client.js';
import { TenantPrisma } from '../prisma/tenant-prisma.service.js';
import { TenantCacheService } from '../redis/cache.service.js';
import type { ContactDto, CreateCustomerDto, CustomerQueryDto, TimelineQueryDto, UpdateContactDto, UpdateCustomerDto } from './customers.dto.js';
import { assertSalesRep, repNames } from './sales-reps.js';

export const toCustomerView = (c: Customer, managerName?: string) => ({
  id: c.id,
  legalName: c.legalName,
  tradeName: c.tradeName,
  cnpj: c.cnpj,
  segment: c.segment,
  size: c.size,
  state: c.state,
  submarket: c.submarket,
  status: c.status,
  creditLimitBrl: moneyOrNull(c.creditLimitBrl),
  riskRating: c.riskRating,
  accountManagerId: c.accountManagerId,
  accountManagerName: managerName ?? null,
  createdAt: c.createdAt.toISOString(),
  updatedAt: c.updatedAt.toISOString(),
  churnedAt: c.churnedAt?.toISOString() ?? null,
  version: c.version,
});

const toContactView = (c: Contact, unmasked: boolean) =>
  applyMask({ id: c.id, customerId: c.customerId, name: c.name, role: c.role, email: c.email, phone: c.phone, primary: c.primary, personalDataMasked: !unmasked }, unmasked);

interface TimelineItem {
  id: string;
  category: string;
  type: string;
  title: string;
  occurredAt: string;
  referenceId: string | null;
  data: unknown;
}

@Injectable()
export class CustomersService {
  constructor(
    private readonly tenant: TenantPrisma,
    private readonly audit: AccessAuditService,
    private readonly cache: TenantCacheService,
    private readonly clock: Clock,
  ) {}

  async list(user: Principal, q: CustomerQueryDto) {
    const req = pageRequest(q, ['legalName', 'createdAt', 'updatedAt', 'segment', 'size', 'state'], 'legalName,asc');
    const where: Record<string, unknown> = {};
    for (const k of ['segment', 'submarket', 'state', 'status', 'accountManagerId'] as const) if (q[k]) where[k] = q[k];
    if (q.companySize) where.size = q.companySize;
    if (q.q) where.OR = [{ legalName: { contains: q.q, mode: 'insensitive' } }, { tradeName: { contains: q.q, mode: 'insensitive' } }, { cnpj: { contains: q.q } }];
    const db = this.tenant.forOrg(user.orgId);
    const [rows, total] = await Promise.all([db.customer.findMany({ where, skip: req.skip, take: req.take, orderBy: [req.orderBy, { id: 'asc' }] }), db.customer.count({ where })]);
    const names = await repNames(db, rows.map((r) => r.accountManagerId));
    return toPage(rows.map((c) => toCustomerView(c, names.get(c.accountManagerId ?? ''))), total, req);
  }

  async load(user: Principal, id: string): Promise<Customer> {
    const c = await this.tenant.forOrg(user.orgId).customer.findUnique({ where: { id } });
    if (!c) throw notFound('Customer', id);
    return c;
  }

  async get(user: Principal, id: string) {
    const db = this.tenant.forOrg(user.orgId);
    const c = await this.load(user, id);
    const [contacts, units, snapshot, contracts, names] = await Promise.all([
      db.contact.findMany({ where: { customerId: id }, orderBy: [{ primary: 'desc' }, { name: 'asc' }] }),
      db.consumerUnit.findMany({ where: { customerId: id }, orderBy: { code: 'asc' } }),
      db.financialSnapshot.findUnique({ where: { customerId: id } }),
      db.contractProjection.findMany({ where: { customerId: id, status: 'ACTIVE' } }),
      repNames(db, [c.accountManagerId]),
    ]);
    const unmasked = canSeePersonalData(user);
    if (unmasked) await this.audit.record(user, contacts.map((x) => ({ resourceType: 'CONTACT' as const, resourceId: x.id, fields: ['email', 'phone'] })));
    return {
      ...toCustomerView(c, names.get(c.accountManagerId ?? '')),
      contacts: contacts.map((x) => toContactView(x, unmasked)),
      consumerUnits: units.map((u) => ({ id: u.id, code: u.code, distributor: u.distributor, submarket: u.submarket, voltageClass: u.voltageClass, contractedDemandKw: u.contractedDemandKw })),
      financialSnapshot: snapshot
        ? {
            openAmount: money(snapshot.openAmount),
            overdueAmount: money(snapshot.overdueAmount),
            overdueInvoiceCount: snapshot.overdueInvoiceCount,
            invoiceCount: snapshot.invoiceCount,
            latePaymentCount: snapshot.latePaymentCount,
            onTimePaymentCount: snapshot.onTimePaymentCount,
            failedPaymentCount: snapshot.failedPaymentCount,
            lastPaymentAt: snapshot.lastPaymentAt?.toISOString() ?? null,
            updatedAt: snapshot.updatedAt.toISOString(),
          }
        : null,
      activeContracts: {
        count: contracts.length,
        monthlyVolumeMwh: energy(contracts.reduce((s, k) => s.plus(dec(k.monthlyVolumeMwh)), ZERO)),
        monthlyRevenueBrl: money(contracts.reduce((s, k) => s.plus(dec(k.monthlyVolumeMwh).mul(dec(k.priceBrlMwh))), ZERO)),
      },
    };
  }

  async create(user: Principal, dto: CreateCustomerDto) {
    const db = this.tenant.forOrg(user.orgId);
    if (dto.accountManagerId) await assertSalesRep(db, dto.accountManagerId);
    if (await db.customer.findFirst({ where: { cnpj: dto.cnpj } })) throw conflict('duplicate-cnpj', `A customer with CNPJ ${dto.cnpj} already exists`);
    const c = await db.customer.create({ data: { ...dto, id: newId(), orgId: user.orgId, status: dto.status ?? 'ACTIVE', createdAt: this.clock.now() } });
    await this.cache.invalidate('growth', user.orgId);
    return toCustomerView(c);
  }

  async update(user: Principal, id: string, dto: UpdateCustomerDto) {
    const c = await this.load(user, id);
    const { version, ...changes } = dto;
    if (c.version !== version) throw conflict('version-conflict', `Customer was modified (current version ${c.version})`, { currentVersion: c.version });
    const db = this.tenant.forOrg(user.orgId);
    const churn = changes.status === 'CHURNED' && c.status !== 'CHURNED' ? { churnedAt: this.clock.now() } : changes.status && changes.status !== 'CHURNED' ? { churnedAt: null } : {};
    const res = await db.customer.updateMany({ where: { id, version }, data: { ...changes, ...churn, version: { increment: 1 } } });
    if (!res.count) throw conflict('version-conflict', 'Customer was modified concurrently');
    await this.cache.invalidate('growth', user.orgId);
    return toCustomerView(await db.customer.findUniqueOrThrow({ where: { id } }));
  }

  async reassign(user: Principal, id: string, accountManagerId: string) {
    const db = this.tenant.forOrg(user.orgId);
    await this.load(user, id);
    await assertSalesRep(db, accountManagerId);
    await db.customer.update({ where: { id }, data: { accountManagerId, version: { increment: 1 } } });
    return toCustomerView(await db.customer.findUniqueOrThrow({ where: { id } }));
  }

  async segmentation(user: Principal) {
    const db = this.tenant.forOrg(user.orgId);
    const where = { status: { not: 'CHURNED' } };
    const [bySegment, bySize, bySubmarket, byState, total] = await Promise.all([
      db.customer.groupBy({ by: ['segment'], where, _count: { _all: true } }),
      db.customer.groupBy({ by: ['size'], where, _count: { _all: true } }),
      db.customer.groupBy({ by: ['submarket'], where, _count: { _all: true } }),
      db.customer.groupBy({ by: ['state'], where, _count: { _all: true } }),
      db.customer.count({ where }),
    ]);
    const fmt = (rows: { _count: { _all: number } }[], key: string) =>
      rows.map((r) => ({ key: (r as Record<string, unknown>)[key] as string, count: r._count._all })).sort((a, b) => b.count - a.count);
    return { totalActiveOrProspect: total, bySegment: fmt(bySegment, 'segment'), bySize: fmt(bySize, 'size'), bySubmarket: fmt(bySubmarket, 'submarket'), byState: fmt(byState, 'state') };
  }

  async contacts(user: Principal, customerId: string) {
    await this.load(user, customerId);
    const rows = await this.tenant.forOrg(user.orgId).contact.findMany({ where: { customerId }, orderBy: [{ primary: 'desc' }, { name: 'asc' }] });
    const unmasked = canSeePersonalData(user);
    if (unmasked) await this.audit.record(user, rows.map((x) => ({ resourceType: 'CONTACT' as const, resourceId: x.id, fields: ['email', 'phone'] })));
    return rows.map((r) => toContactView(r, unmasked));
  }

  async addContact(user: Principal, customerId: string, dto: ContactDto) {
    await this.load(user, customerId);
    const db = this.tenant.forOrg(user.orgId);
    const contact = await db.$transaction(async (tx) => {
      if (dto.primary) await tx.contact.updateMany({ where: { customerId }, data: { primary: false } });
      return tx.contact.create({ data: { ...dto, id: newId(), orgId: user.orgId, customerId, primary: dto.primary ?? false } });
    });
    return toContactView(contact, true);
  }

  async updateContact(user: Principal, customerId: string, contactId: string, dto: UpdateContactDto) {
    const db = this.tenant.forOrg(user.orgId);
    const existing = await db.contact.findFirst({ where: { id: contactId, customerId } });
    if (!existing) throw notFound('Contact', contactId);
    const contact = await db.$transaction(async (tx) => {
      if (dto.primary) await tx.contact.updateMany({ where: { customerId, id: { not: contactId } }, data: { primary: false } });
      return tx.contact.update({ where: { id: contactId }, data: dto });
    });
    return toContactView(contact, true);
  }

  async contracts(user: Principal, customerId: string) {
    await this.load(user, customerId);
    const rows = await this.tenant.forOrg(user.orgId).contractProjection.findMany({ where: { customerId }, orderBy: { startDate: 'desc' } });
    return rows.map((k) => ({
      id: k.id,
      code: k.code,
      type: k.type,
      status: k.status,
      submarket: k.submarket,
      startDate: isoDate(k.startDate),
      endDate: isoDate(k.endDate),
      termMonths: k.termMonths,
      monthlyVolumeMwh: energy(k.monthlyVolumeMwh),
      priceBrlMwh: money(k.priceBrlMwh),
      opportunityId: k.opportunityId,
    }));
  }

  async timeline(user: Principal, customerId: string, q: TimelineQueryDto) {
    await this.load(user, customerId);
    const db = this.tenant.forOrg(user.orgId);
    const page = q.page ?? 0;
    const size = q.size ?? 20;
    const take = (page + 1) * size;
    const want = (c: string) => !q.category || q.category === c;
    const eventCategories = ['FINANCIAL', 'ENERGY', 'CX'].filter(want);
    const items: TimelineItem[] = [];
    let total = 0;
    const tasks: Promise<void>[] = [];
    if (want('CRM')) {
      tasks.push(
        Promise.all([
          db.activity.findMany({ where: { customerId }, orderBy: { occurredAt: 'desc' }, take }),
          db.activity.count({ where: { customerId } }),
        ]).then(([rows, n]) => {
          total += n;
          rows.forEach((a) => items.push({ id: a.id, category: 'CRM', type: `ACTIVITY_${a.type}`, title: a.subject, occurredAt: a.occurredAt.toISOString(), referenceId: a.opportunityId, data: { ownerId: a.ownerId, description: a.description } }));
        }),
      );
    }
    if (eventCategories.length) {
      tasks.push(
        Promise.all([
          db.timelineEvent.findMany({ where: { customerId, category: { in: eventCategories } }, orderBy: { occurredAt: 'desc' }, take }),
          db.timelineEvent.count({ where: { customerId, category: { in: eventCategories } } }),
        ]).then(([rows, n]) => {
          total += n;
          rows.forEach((e) => items.push({ id: e.id, category: e.category, type: e.type, title: e.title, occurredAt: e.occurredAt.toISOString(), referenceId: e.referenceId, data: e.data }));
        }),
      );
    }
    if (want('CX')) {
      tasks.push(
        Promise.all([
          db.supportTicket.findMany({ where: { customerId }, orderBy: { openedAt: 'desc' }, take }),
          db.supportTicket.count({ where: { customerId } }),
          db.satisfactionSurvey.findMany({ where: { customerId }, orderBy: { answeredAt: 'desc' }, take }),
          db.satisfactionSurvey.count({ where: { customerId } }),
        ]).then(([tickets, nt, surveys, ns]) => {
          total += nt + ns;
          tickets.forEach((t) => items.push({ id: t.id, category: 'CX', type: 'TICKET_OPENED', title: t.subject, occurredAt: t.openedAt.toISOString(), referenceId: t.id, data: { priority: t.priority, status: t.status } }));
          surveys.forEach((s) => items.push({ id: s.id, category: 'CX', type: `SURVEY_${s.type}`, title: `${s.type} ${s.score}/10`, occurredAt: s.answeredAt.toISOString(), referenceId: s.id, data: { score: s.score, comment: s.comment } }));
        }),
      );
    }
    await Promise.all(tasks);
    items.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || a.id.localeCompare(b.id));
    return { items: items.slice(page * size, page * size + size), page, size, total };
  }

  async assertExists(user: Principal, customerId: string): Promise<void> {
    const found = await this.tenant.forOrg(user.orgId).customer.count({ where: { id: customerId } });
    if (!found) throw unprocessable('unknown-customer', `Customer ${customerId} not found`, [{ field: 'customerId', message: 'unknown customer' }]);
  }
}
