import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadConfig } from '../config/app-config.js';
import { scoreLead } from '../crm/lead-scoring.js';
import { ONBOARDING_STEPS } from '../cx/onboarding-steps.js';
import { deterministicId } from '../common/ids.js';
import { PrismaClient } from '../generated/prisma/client.js';
import { computeSnapshot } from '../messaging/financial-snapshot.js';
import { STAGES } from '../pipeline/stages.js';

type Row = Record<string, any>;

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? 'true'];
  }),
);
const profile = args.profile ?? process.env.SEED_PROFILE ?? 'dev';
const dir = resolve(args.dir ?? process.env.SEED_DIR ?? join(import.meta.dirname, '..', '..', '..', '..', 'data', 'seed', profile));
const config = loadConfig();
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: config.databaseUrl, max: 8 }) });
const now = config.referenceDate ? new Date(`${config.referenceDate}T12:00:00Z`) : new Date();

const read = <T = Row>(name: string): T[] => JSON.parse(readFileSync(join(dir, `${name}.json`), 'utf8')) as T[];
const date = (s: string | null | undefined) => (s ? new Date(s.length === 10 ? `${s}T00:00:00Z` : s) : null);
const timings: Record<string, number> = {};

async function insert(name: string, model: any, rows: Row[], chunk = 1000) {
  const t = performance.now();
  let inserted = 0;
  for (let i = 0; i < rows.length; i += chunk) inserted += (await model.createMany({ data: rows.slice(i, i + chunk), skipDuplicates: true })).count;
  timings[name] = Math.round(performance.now() - t);
  console.log(`${name.padEnd(24)} ${String(rows.length).padStart(6)} rows, ${String(inserted).padStart(6)} new  (${timings[name]} ms)`);
}

async function reset() {
  const tables = [
    'timeline_events', 'financial_snapshots', 'invoices_projection', 'onboarding_steps', 'onboardings', 'satisfaction_surveys', 'support_tickets',
    'activities', 'opportunity_stage_history', 'opportunities', 'leads', 'contracts_projection', 'consumer_units', 'contacts', 'customers',
    'marketing_spend', 'sales_reps', 'users_projection', 'organizations', 'outbox_events', 'processed_events', 'personal_data_access_log',
  ];
  await prisma.$executeRawUnsafe(`TRUNCATE ${tables.join(', ')}`);
  console.log('reset: truncated commercial tables');
}

async function main() {
  const started = performance.now();
  console.log(`seed profile=${profile} dir=${dir} reference=${now.toISOString().slice(0, 10)}`);
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  if (args.reset === 'true') await reset();

  const orgs = read('organizations');
  await insert('organizations', prisma.organization, orgs.map((o) => ({ id: o.id, name: o.name, slug: o.slug, cnpj: o.cnpj, createdAt: date(o.createdAt) })));

  const reps = read('salesReps');
  await insert('salesReps', prisma.salesRep, reps.map((r) => ({ id: r.id, orgId: r.orgId, name: r.name, email: r.email, role: r.role, active: r.active })));

  const users = new Map<string, Row>();
  for (const r of reps) users.set(r.id, { id: r.id, orgId: r.orgId, username: r.email.split('@')[0], name: r.name, email: r.email, roles: [r.role], source: 'SALES_REP', active: r.active });
  for (const u of manifest.demoUsers ?? []) {
    users.set(u.id, { id: u.id, orgId: u.orgId, username: u.username, name: u.name, email: users.get(u.id)?.email ?? null, roles: [u.role], source: 'KEYCLOAK_DEMO', active: true });
  }
  await insert('usersProjection', prisma.userProjection, [...users.values()]);

  const customers = read('customers');
  await insert('customers', prisma.customer, customers.map((c) => ({
    id: c.id, orgId: c.orgId, legalName: c.legalName, tradeName: c.tradeName, cnpj: c.cnpj, segment: c.segment, size: c.size, state: c.state, submarket: c.submarket,
    status: c.status, creditLimitBrl: c.creditLimitBrl, riskRating: c.riskRating, accountManagerId: c.accountManagerId, createdAt: date(c.createdAt), churnedAt: date(c.churnedAt),
  })));
  await insert('contacts', prisma.contact, read('contacts').map((c) => ({ id: c.id, orgId: c.orgId, customerId: c.customerId, name: c.name, role: c.role, email: c.email, phone: c.phone, primary: c.primary })));
  await insert('consumerUnits', prisma.consumerUnit, read('consumerUnits').map((u) => ({ id: u.id, orgId: u.orgId, customerId: u.customerId, code: u.code, distributor: u.distributor, submarket: u.submarket, voltageClass: u.voltageClass, contractedDemandKw: u.contractedDemandKw })));

  const contracts = read('contracts').filter((c) => c.type === 'SALE' && c.customerId);
  await insert('contractsProjection', prisma.contractProjection, contracts.map((c) => ({
    id: c.id, orgId: c.orgId, code: c.code, type: c.type, customerId: c.customerId, counterpartyName: c.counterpartyName, submarket: c.submarket, startDate: date(c.startDate), endDate: date(c.endDate),
    termMonths: c.termMonths, monthlyVolumeMwh: c.monthlyVolumeMwh, priceBrlMwh: c.priceBrlMwh, status: c.status, renewalOfId: c.renewalOfId, activatedAt: date(c.approvedAt),
  })));

  const opps = read('opportunities');
  const wonByLead = new Map(opps.filter((o) => o.stage === 'CONTRACT_SIGNED').map((o) => [o.leadId, o.closedAt]));
  await insert('leads', prisma.lead, read('leads').map((l) => ({
    id: l.id, orgId: l.orgId, companyName: l.companyName, cnpj: l.cnpj, contactName: l.contactName, email: l.email, phone: l.phone, source: l.source, segment: l.segment, submarket: l.submarket,
    estimatedMonthlyMwh: l.estimatedMonthlyMwh, currentDistributorBillBrl: l.currentDistributorBillBrl, status: l.status, ownerId: l.ownerId, score: scoreLead(l).score,
    createdAt: date(l.createdAt), qualifiedAt: date(l.qualifiedAt), disqualifiedReason: l.disqualifiedReason,
    disqualifiedAt: l.status === 'DISQUALIFIED' ? new Date(date(l.createdAt)!.getTime() + 7 * 86_400_000) : null,
    convertedAt: l.status === 'CONVERTED' ? date(wonByLead.get(l.id) ?? l.qualifiedAt) : null,
  })));

  const positions = new Map<string, number>();
  const ordered = [...opps].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
  const oppRows = ordered.map((o) => {
    const key = `${o.orgId}|${o.stage}`;
    const position = positions.get(key) ?? 0;
    positions.set(key, position + 1);
    const closed = o.closedAt ? new Date(o.closedAt) : null;
    const startDate = o.stage === 'CONTRACT_SIGNED' && closed ? new Date(Date.UTC(closed.getUTCFullYear(), closed.getUTCMonth() + 1, 1)) : null;
    return {
      id: o.id, orgId: o.orgId, leadId: o.leadId, customerId: o.customerId, title: o.title, stage: o.stage, position, monthlyVolumeMwh: o.monthlyVolumeMwh, proposedPriceBrlMwh: o.proposedPriceBrlMwh,
      termMonths: o.termMonths, startDate, estimatedValueBrl: o.estimatedValueBrl, ownerId: o.ownerId, createdAt: date(o.createdAt), closedAt: closed, lostReason: o.lostReason,
      updatedAt: date(o.stageHistory[o.stageHistory.length - 1]?.at ?? o.createdAt),
    };
  });
  if (oppRows.some((o) => !STAGES.includes(o.stage))) throw new Error('unknown stage in seed');
  await insert('opportunities', prisma.opportunity, oppRows);
  await insert('stageHistory', prisma.opportunityStageHistory, opps.flatMap((o) =>
    o.stageHistory.map((h: Row, i: number) => ({
      id: deterministicId('stage-history', o.id, String(i)), orgId: o.orgId, opportunityId: o.id, fromStage: i ? o.stageHistory[i - 1].stage : null, toStage: h.stage,
      changedAt: date(h.at), changedBy: o.ownerId, reason: h.stage === 'LOST' ? o.lostReason : null,
    })),
  ));
  await insert('activities', prisma.activity, read('activities').map((a) => ({
    id: a.id, orgId: a.orgId, type: a.type, subject: a.subject, opportunityId: a.opportunityId, customerId: a.customerId, leadId: a.leadId, ownerId: a.ownerId, occurredAt: date(a.occurredAt), completed: a.completed,
  })));
  await insert('supportTickets', prisma.supportTicket, read('supportTickets').map((t) => ({
    id: t.id, orgId: t.orgId, customerId: t.customerId, subject: t.subject, category: t.category, priority: t.priority, status: t.status, slaHours: t.slaHours, openedAt: date(t.openedAt), resolvedAt: date(t.resolvedAt),
  })));
  await insert('satisfactionSurveys', prisma.satisfactionSurvey, read('satisfactionSurveys').map((s) => ({
    id: s.id, orgId: s.orgId, customerId: s.customerId, type: s.type, score: s.score, comment: s.comment, answeredAt: date(s.answeredAt),
  })));
  const onboardings = read('onboardings');
  await insert('onboardings', prisma.onboarding, onboardings.map((o) => ({ id: o.id, orgId: o.orgId, customerId: o.customerId, status: o.status, startedAt: date(o.startedAt), completedAt: date(o.completedAt) })));
  await insert('onboardingSteps', prisma.onboardingStep, onboardings.flatMap((o) =>
    (o.steps ?? ONBOARDING_STEPS).map((code: string, i: number) => ({
      id: deterministicId('onboarding-step', o.id, code), orgId: o.orgId, onboardingId: o.id, code, sequence: i + 1,
      status: o.status === 'COMPLETED' ? 'DONE' : i === 0 ? 'IN_PROGRESS' : 'PENDING', completedAt: o.status === 'COMPLETED' ? date(o.completedAt) : null,
    })),
  ));
  await insert('marketingSpend', prisma.marketingSpend, read('marketingSpend').map((m) => ({
    id: deterministicId('marketing', m.orgId, m.competence, m.channel), orgId: m.orgId, competence: m.competence, channel: m.channel, amount: m.amount,
  })));

  // Financial projection, built as if consumed from financial.* events.
  const invoices = read('invoices');
  const payments = read('payments');
  const attempts = read('paymentAttempts').filter((a) => a.status === 'FAILED');
  const paysByInvoice = new Map<string, Row[]>();
  for (const p of payments) paysByInvoice.set(p.invoiceId, [...(paysByInvoice.get(p.invoiceId) ?? []), p]);
  const invRows = invoices.map((i) => {
    const pays = paysByInvoice.get(i.id) ?? [];
    const last = pays.map((p) => p.paidAt as string).sort().pop() ?? null;
    return {
      id: i.id, orgId: i.orgId, customerId: i.customerId, contractId: i.contractId, number: i.number, competence: i.competence, amount: i.amount, paidAmount: i.paidAmount,
      issueDate: date(i.issueDate), dueDate: date(i.dueDate), status: i.status, paidLate: pays.some((p) => p.paidAt.slice(0, 10) > i.dueDate), lastPaidAt: date(last),
      daysOverdue: i.status === 'OVERDUE' ? Math.floor((now.getTime() - date(i.dueDate)!.getTime()) / 86_400_000) : null,
    };
  });
  await insert('invoicesProjection', prisma.invoiceProjection, invRows);

  const invByCustomer = new Map<string, Row[]>();
  for (const r of invRows) invByCustomer.set(r.customerId, [...(invByCustomer.get(r.customerId) ?? []), r]);
  const invoiceOwner = new Map(invoices.map((i) => [i.id, i]));
  const failed = new Map<string, { count: number; last: string }>();
  for (const a of attempts) {
    const inv = invoiceOwner.get(a.invoiceId);
    if (!inv) continue;
    const f = failed.get(inv.customerId) ?? { count: 0, last: '' };
    failed.set(inv.customerId, { count: f.count + 1, last: a.attemptedAt > f.last ? a.attemptedAt : f.last });
  }
  const orgOfCustomer = new Map(customers.map((c) => [c.id, c.orgId]));
  await insert('financialSnapshots', prisma.financialSnapshot, [...invByCustomer.entries()].map(([customerId, rows]) => {
    const s = computeSnapshot(rows as never, now);
    const f = failed.get(customerId);
    return {
      customerId, orgId: orgOfCustomer.get(customerId) ?? rows[0].orgId, openAmount: s.openAmount.toFixed(2), overdueAmount: s.overdueAmount.toFixed(2), overdueInvoiceCount: s.overdueInvoiceCount,
      invoiceCount: s.invoiceCount, latePaymentCount: s.latePaymentCount, onTimePaymentCount: s.onTimePaymentCount, failedPaymentCount: f?.count ?? 0,
      lastPaymentAt: s.lastPaymentAt, lastFailedPaymentAt: date(f?.last || null),
    };
  }));

  const timeline: Row[] = [];
  for (const c of contracts) {
    if (!c.approvedAt) continue;
    timeline.push({ id: deterministicId('tl', 'contract', c.id), orgId: c.orgId, customerId: c.customerId, category: 'ENERGY', type: 'CONTRACT_ACTIVATED', title: `Contrato ${c.code} ativado`, occurredAt: date(c.approvedAt), referenceId: c.id, data: { code: c.code, monthlyVolumeMwh: c.monthlyVolumeMwh, priceBrlMwh: c.priceBrlMwh } });
  }
  for (const i of invoices) {
    timeline.push({ id: deterministicId('tl', 'invoice', i.id), orgId: i.orgId, customerId: i.customerId, category: 'FINANCIAL', type: 'INVOICE_ISSUED', title: `Fatura ${i.number} emitida`, occurredAt: date(i.issueDate), referenceId: i.id, data: { amount: i.amount, competence: i.competence, dueDate: i.dueDate } });
    if (i.status === 'OVERDUE') timeline.push({ id: deterministicId('tl', 'overdue', i.id), orgId: i.orgId, customerId: i.customerId, category: 'FINANCIAL', type: 'INVOICE_OVERDUE', title: 'Fatura vencida', occurredAt: new Date(date(i.dueDate)!.getTime() + 86_400_000), referenceId: i.id, data: { amount: i.amount, dueDate: i.dueDate } });
  }
  for (const p of payments) {
    timeline.push({ id: deterministicId('tl', 'payment', p.id), orgId: p.orgId, customerId: p.customerId, category: 'FINANCIAL', type: 'PAYMENT_CONFIRMED', title: `Pagamento confirmado (${p.method})`, occurredAt: date(p.paidAt), referenceId: p.id, data: { amount: p.amount, invoiceId: p.invoiceId } });
  }
  for (const a of attempts) {
    const inv = invoiceOwner.get(a.invoiceId);
    if (inv) timeline.push({ id: deterministicId('tl', 'failed', a.id), orgId: a.orgId, customerId: inv.customerId, category: 'FINANCIAL', type: 'PAYMENT_FAILED', title: `Falha no pagamento: ${a.failureReason}`, occurredAt: date(a.attemptedAt), referenceId: a.id, data: { amount: a.amount, invoiceId: a.invoiceId, reason: a.failureReason } });
  }
  await insert('timelineEvents', prisma.timelineEvent, timeline, 2000);

  const total = Math.round(performance.now() - started);
  console.log(`seed completed in ${total} ms`);
  console.log(JSON.stringify({ profile, totalMs: total, timings }));
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
