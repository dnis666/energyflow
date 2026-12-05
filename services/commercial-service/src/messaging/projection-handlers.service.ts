import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';
import { parseDate } from '../common/dates.js';
import { dec } from '../common/decimal.js';
import { newId } from '../common/ids.js';
import { createOnboarding } from '../cx/onboarding-steps.js';
import type { TenantTx } from '../prisma/tenant-prisma.service.js';
import type { EventEnvelope } from './envelope.js';
import { PoisonMessageError } from './envelope.js';
import { computeSnapshot } from './financial-snapshot.js';
import type { ConsumedTopic } from './topics.js';

const required = (p: Record<string, unknown>, fields: string[]) => {
  const missing = fields.filter((f) => p[f] === undefined || p[f] === null);
  if (missing.length) throw new PoisonMessageError(`payload missing ${missing.join(', ')}`);
};

@Injectable()
export class ProjectionHandlers {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  private now(): Date {
    return this.config.referenceDate ? new Date(`${this.config.referenceDate}T12:00:00Z`) : new Date();
  }

  /** Returns false when the event is valid but irrelevant to this context. */
  async handle(tx: TenantTx, topic: ConsumedTopic, env: EventEnvelope): Promise<boolean> {
    switch (topic) {
      case 'energy.contract.activated.v1':
        return this.contractActivated(tx, env);
      case 'financial.invoice.issued.v1':
        return this.invoiceIssued(tx, env);
      case 'financial.payment.confirmed.v1':
        return this.paymentConfirmed(tx, env);
      case 'financial.payment.failed.v1':
        return this.paymentFailed(tx, env);
      case 'financial.invoice.overdue.v1':
        return this.invoiceOverdue(tx, env);
      default:
        return false;
    }
  }

  private timeline(tx: TenantTx, env: EventEnvelope, customerId: string, category: string, type: string, title: string, referenceId: string, data: object) {
    return tx.timelineEvent.create({
      data: { id: newId(), orgId: env.orgId, customerId, category, type, title, occurredAt: new Date(env.occurredAt), referenceId, data, sourceEventId: env.eventId },
    });
  }

  async contractActivated(tx: TenantTx, env: EventEnvelope): Promise<boolean> {
    const p = env.payload as any;
    required(p, ['contractId', 'type', 'counterparty', 'startDate', 'endDate', 'monthlyVolumeMwh', 'priceBrlMwh']);
    if (p.type !== 'SALE') return false;
    const cp = p.counterparty;
    let customer =
      (await tx.customer.findUnique({ where: { id: cp.id } })) ?? (cp.document ? await tx.customer.findFirst({ where: { cnpj: cp.document } }) : null);
    if (!customer) {
      customer = await tx.customer.create({
        data: { id: cp.id, orgId: env.orgId, legalName: cp.name, cnpj: cp.document ?? '', segment: 'NAO_INFORMADO', size: 'NAO_INFORMADO', state: '--', submarket: p.submarket ?? 'SE', status: 'ACTIVE' },
      });
    } else if (customer.status !== 'ACTIVE') {
      await tx.customer.update({ where: { id: customer.id }, data: { status: 'ACTIVE', churnedAt: null, version: { increment: 1 } } });
    }
    const start = parseDate(p.startDate);
    const end = parseDate(p.endDate);
    const contract = {
      code: p.code ?? p.contractId,
      type: 'SALE',
      customerId: customer.id,
      counterpartyName: cp.name,
      submarket: p.submarket ?? customer.submarket,
      startDate: start,
      endDate: end,
      monthlyVolumeMwh: dec(p.monthlyVolumeMwh).toString(),
      priceBrlMwh: dec(p.priceBrlMwh).toString(),
      status: 'ACTIVE',
      opportunityId: p.opportunityId ?? null,
      activatedAt: new Date(env.occurredAt),
    };
    await tx.contractProjection.upsert({ where: { id: p.contractId }, create: { id: p.contractId, orgId: env.orgId, ...contract }, update: contract });
    if (p.opportunityId) {
      await tx.opportunity.updateMany({ where: { id: p.opportunityId }, data: { contractId: p.contractId, customerId: customer.id } });
    }
    const existing = await tx.onboarding.findFirst({ where: { customerId: customer.id, OR: [{ contractId: p.contractId }, { status: { in: ['IN_PROGRESS', 'NOT_STARTED'] } }] } });
    await this.timeline(tx, env, customer.id, 'ENERGY', 'CONTRACT_ACTIVATED', `Contrato ${contract.code} ativado`, p.contractId, {
      code: contract.code,
      monthlyVolumeMwh: p.monthlyVolumeMwh,
      priceBrlMwh: p.priceBrlMwh,
      startDate: p.startDate,
      endDate: p.endDate,
    });
    if (!existing) {
      const onboardingId = await createOnboarding(tx, env.orgId, customer.id, p.contractId, new Date(env.occurredAt));
      await this.timeline(tx, env, customer.id, 'CX', 'ONBOARDING_STARTED', 'Onboarding iniciado', onboardingId, { contractId: p.contractId });
    }
    return true;
  }

  async invoiceIssued(tx: TenantTx, env: EventEnvelope): Promise<boolean> {
    const p = env.payload as any;
    required(p, ['invoiceId', 'customerId', 'competence', 'amount', 'issueDate', 'dueDate']);
    const data = {
      customerId: p.customerId,
      contractId: p.contractId ?? null,
      number: p.number ?? null,
      competence: p.competence,
      amount: dec(p.amount).toString(),
      issueDate: parseDate(p.issueDate),
      dueDate: parseDate(p.dueDate),
    };
    await tx.invoiceProjection.upsert({ where: { id: p.invoiceId }, create: { id: p.invoiceId, orgId: env.orgId, status: 'OPEN', ...data }, update: data });
    await this.timeline(tx, env, p.customerId, 'FINANCIAL', 'INVOICE_ISSUED', `Fatura ${p.number ?? ''} emitida`.replace('  ', ' '), p.invoiceId, {
      amount: p.amount,
      competence: p.competence,
      dueDate: p.dueDate,
    });
    await this.refreshSnapshot(tx, env.orgId, p.customerId);
    return true;
  }

  async paymentConfirmed(tx: TenantTx, env: EventEnvelope): Promise<boolean> {
    const p = env.payload as any;
    required(p, ['paymentId', 'invoiceId', 'customerId', 'amount', 'paidAt', 'invoiceStatus']);
    const paidAt = new Date(p.paidAt);
    const inv = await tx.invoiceProjection.findUnique({ where: { id: p.invoiceId } });
    if (inv) {
      const paidLate = paidAt.toISOString().slice(0, 10) > inv.dueDate.toISOString().slice(0, 10);
      await tx.invoiceProjection.update({
        where: { id: inv.id },
        data: { paidAmount: dec(inv.paidAmount).plus(dec(p.amount)).toString(), status: p.invoiceStatus, paidLate: inv.paidLate || paidLate, lastPaidAt: paidAt },
      });
    } else {
      await tx.invoiceProjection.create({
        data: {
          id: p.invoiceId, orgId: env.orgId, customerId: p.customerId, competence: p.paidAt.slice(0, 7), amount: dec(p.amount).toString(), paidAmount: dec(p.amount).toString(),
          issueDate: parseDate(p.paidAt), dueDate: parseDate(p.paidAt), status: p.invoiceStatus, lastPaidAt: paidAt,
        },
      });
    }
    await this.timeline(tx, env, p.customerId, 'FINANCIAL', 'PAYMENT_CONFIRMED', `Pagamento confirmado (${p.method ?? 'N/D'})`, p.paymentId, {
      amount: p.amount,
      invoiceId: p.invoiceId,
      invoiceStatus: p.invoiceStatus,
    });
    await this.refreshSnapshot(tx, env.orgId, p.customerId);
    return true;
  }

  async paymentFailed(tx: TenantTx, env: EventEnvelope): Promise<boolean> {
    const p = env.payload as any;
    required(p, ['attemptId', 'invoiceId', 'customerId', 'amount', 'attemptedAt']);
    const at = new Date(p.attemptedAt);
    await this.refreshSnapshot(tx, env.orgId, p.customerId, at);
    await this.timeline(tx, env, p.customerId, 'FINANCIAL', 'PAYMENT_FAILED', `Falha no pagamento: ${p.reason ?? 'motivo não informado'}`, p.attemptId, {
      amount: p.amount,
      invoiceId: p.invoiceId,
      reason: p.reason,
    });
    return true;
  }

  async invoiceOverdue(tx: TenantTx, env: EventEnvelope): Promise<boolean> {
    const p = env.payload as any;
    required(p, ['invoiceId', 'customerId', 'amount', 'outstanding', 'dueDate', 'daysOverdue']);
    const paid = dec(p.amount).minus(dec(p.outstanding)).toString();
    await tx.invoiceProjection.upsert({
      where: { id: p.invoiceId },
      create: {
        id: p.invoiceId, orgId: env.orgId, customerId: p.customerId, competence: p.dueDate.slice(0, 7), amount: dec(p.amount).toString(), paidAmount: paid,
        issueDate: parseDate(p.dueDate), dueDate: parseDate(p.dueDate), status: 'OVERDUE', daysOverdue: p.daysOverdue,
      },
      update: { status: 'OVERDUE', daysOverdue: p.daysOverdue, paidAmount: paid },
    });
    await this.timeline(tx, env, p.customerId, 'FINANCIAL', 'INVOICE_OVERDUE', `Fatura vencida há ${p.daysOverdue} dia(s)`, p.invoiceId, {
      amount: p.amount,
      outstanding: p.outstanding,
      dueDate: p.dueDate,
    });
    await this.refreshSnapshot(tx, env.orgId, p.customerId);
    return true;
  }

  async refreshSnapshot(tx: TenantTx, orgId: string, customerId: string, failedAt?: Date): Promise<void> {
    const invoices = await tx.invoiceProjection.findMany({
      where: { customerId },
      select: { amount: true, paidAmount: true, dueDate: true, status: true, paidLate: true, lastPaidAt: true },
    });
    const s = computeSnapshot(invoices, this.now());
    const values = {
      openAmount: s.openAmount.toFixed(2),
      overdueAmount: s.overdueAmount.toFixed(2),
      overdueInvoiceCount: s.overdueInvoiceCount,
      invoiceCount: s.invoiceCount,
      latePaymentCount: s.latePaymentCount,
      onTimePaymentCount: s.onTimePaymentCount,
      lastPaymentAt: s.lastPaymentAt,
    };
    await tx.financialSnapshot.upsert({
      where: { customerId },
      create: { customerId, orgId, ...values, failedPaymentCount: failedAt ? 1 : 0, lastFailedPaymentAt: failedAt ?? null },
      update: { ...values, ...(failedAt ? { failedPaymentCount: { increment: 1 }, lastFailedPaymentAt: failedAt } : {}) },
    });
  }
}
