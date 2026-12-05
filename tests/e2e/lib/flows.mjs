import { createHmac, randomInt, randomUUID } from 'node:crypto';
import { config } from './config.mjs';
import { api, get, post, COM, ENERGY, FIN } from './http.mjs';
import { assert, eq, expectStatus, poll } from './harness.mjs';

export const RUN_ID = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');

/** Random CNPJ with valid check digits, formatted 00.000.000/0000-00. */
export function randomCnpj() {
  const base = Array.from({ length: 8 }, () => randomInt(10)).concat([0, 0, 0, 1]);
  const dv = (digits) => {
    const weights = digits.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = digits.reduce((acc, d, i) => acc + d * weights[i], 0);
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const d1 = dv(base);
  const d2 = dv([...base, d1]);
  const s = [...base, d1, d2].join('');
  return `${s.slice(0, 2)}.${s.slice(2, 5)}.${s.slice(5, 8)}/${s.slice(8, 12)}-${s.slice(12)}`;
}

export const uniqueName = (scenario) => `E2E ${RUN_ID} ${scenario} ${randomUUID().slice(0, 6)}`;

/** Lead (vendedor) -> qualify -> opportunity in QUALIFIED_LEAD. */
export async function createQualifiedOpportunity({ as = 'vendedor', companyName, monthlyMwh }) {
  const cnpj = randomCnpj();
  const lead = expectStatus(
    await post(`${COM}/leads`, {
      companyName,
      cnpj,
      contactName: 'Contato E2E',
      email: 'contato.e2e@example.com',
      phone: '+55 11 90000-0000',
      source: 'INBOUND',
      segment: 'INDUSTRIA',
      submarket: 'SE',
      state: 'SP',
      estimatedMonthlyMwh: monthlyMwh,
    }, { as }),
    201,
    'create lead',
  );
  eq(lead.status, 'NEW', 'new lead status');
  const q = expectStatus(await post(`${COM}/leads/${lead.id}/qualify`, { version: lead.version }, { as }), 200, 'qualify lead');
  eq(q.lead.status, 'QUALIFIED', 'qualified lead status');
  assert(q.opportunityId, 'qualify returned no opportunityId');
  const opp = expectStatus(await get(`${COM}/opportunities/${q.opportunityId}`, { as }), 200, 'get opportunity');
  eq(opp.stage, 'QUALIFIED_LEAD', 'opportunity stage after qualification');
  return { lead: q.lead, opp, cnpj };
}

/** Moves the card one stage at a time up to CONTRACT_SIGNED. Returns { opp, stages, signedAt }. */
export async function signOpportunity(opp, proposal, { as = 'vendedor' } = {}) {
  let current = opp;
  const stages = [];
  for (const toStage of ['CONTACT_ESTABLISHED', 'PROPOSAL', 'NEGOTIATION', 'CONTRACT_SIGNED']) {
    const body = { toStage, position: 0, version: current.version };
    if (toStage === 'CONTRACT_SIGNED') body.proposal = proposal;
    const res = await post(`${COM}/opportunities/${current.id}/move`, body, { as });
    current = expectStatus(res, 200, `move opportunity to ${toStage}`);
    eq(current.stage, toStage, `stage after move to ${toStage}`);
    stages.push(toStage);
  }
  assert(current.customerId, 'signed opportunity has no customerId');
  return { opp: current, stages, signedAt: performance.now() };
}

export async function awaitTradingContract(opportunityId, customerId, since) {
  return poll(
    `trading contract for opportunity ${opportunityId}`,
    async () => {
      const res = await get(`${ENERGY}/contracts?customerId=${customerId}&size=50`, { as: 'trader' });
      if (res.status !== 200) return null;
      for (const s of res.body.items) {
        const c = await get(`${ENERGY}/contracts/${s.id}`, { as: 'trader' });
        if (c.status === 200 && c.body.originOpportunityId === opportunityId) return c.body;
      }
      return null;
    },
    { since },
  );
}

export async function awaitBillingSchedule(contractId, since, opts = {}) {
  return poll(
    `billing schedule for contract ${contractId}`,
    async () => {
      const res = await get(`${FIN}/billing-schedule?contractId=${contractId}&size=200`, { as: 'financeiro' });
      return res.status === 200 && res.body.total > 0 ? res.body : null;
    },
    { since, ...opts },
  );
}

export async function findInvoices(contractId, competence, customerId, as = 'financeiro') {
  const res = await get(`${FIN}/invoices?competence=${competence}&customerId=${customerId}&size=50`, { as });
  if (res.status !== 200) return null;
  return res.body.items.filter((i) => i.contractId === contractId);
}

export async function awaitInvoice(contractId, competence, customerId, since, opts = {}) {
  return poll(
    `invoice for contract ${contractId} competence ${competence}`,
    async () => {
      const list = await findInvoices(contractId, competence, customerId);
      return list && list.length ? list[0] : null;
    },
    { since, ...opts },
  );
}

export async function timeline(customerId, as = 'cs') {
  const res = await get(`${COM}/customers/${customerId}/timeline?size=100`, { as });
  return res.status === 200 ? res.body.items : null;
}

export async function awaitTimeline(customerId, predicate, what, since) {
  return poll(what, async () => (await timeline(customerId))?.find(predicate) ?? null, { since });
}

/** Full commercial -> trading -> (approval) chain. Returns everything a scenario needs. */
export async function leadToActiveContract(sc, { scenario, volume = '500.000', price = '200.00', termMonths = 12, startDate = '2026-11-01', approver = 'trader' }) {
  const companyName = uniqueName(scenario);
  const created = await createQualifiedOpportunity({ companyName, monthlyMwh: volume });
  const signed = await signOpportunity(created.opp, { monthlyVolumeMwh: volume, proposedPriceBrlMwh: price, termMonths, startDate });
  const c = await awaitTradingContract(signed.opp.id, signed.opp.customerId, signed.signedAt);
  sc.latency('commercial.opportunity.won -> trading contract PENDING_APPROVAL', c.ms);
  eq(c.value.status, 'PENDING_APPROVAL', 'contract status from opportunity.won');
  let contract = c.value;
  let approvedAt = null;
  if (approver) {
    const res = await post(`${ENERGY}/contracts/${contract.id}/approve`, undefined, { as: approver });
    contract = expectStatus(res, 200, `approve contract as ${approver}`);
    approvedAt = performance.now();
    eq(contract.status, 'ACTIVE', 'status after approval (start date in the past)');
    const sched = await awaitBillingSchedule(contract.id, approvedAt);
    sc.latency('energy.contract.activated -> financial billing schedule', sched.ms);
  }
  return { companyName, lead: created.lead, cnpj: created.cnpj, opp: signed.opp, contract, approvedAt, customerId: signed.opp.customerId };
}

export function signWebhook(body, secret = config.webhookSecret) {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
}

export function webhookBody({ eventId = randomUUID(), type = 'CHARGE_PAID', providerReference, amount, occurredAt = new Date(), failureReason = null }) {
  return JSON.stringify({
    eventId,
    type,
    providerReference,
    amount,
    occurredAt: occurredAt.toISOString().replace(/\.\d{3}Z$/, 'Z'),
    failureReason,
  });
}

export async function sendWebhook(body, signature = signWebhook(body)) {
  return api('POST', `${FIN}/webhooks/payment-provider`, { raw: body, headers: { 'X-Provider-Signature': signature } });
}

export async function invoiceDetail(invoiceId, as = 'financeiro') {
  return expectStatus(await get(`${FIN}/invoices/${invoiceId}`, { as }), 200, `get invoice ${invoiceId}`);
}

export async function trialBalance() {
  return expectStatus(await get(`${FIN}/ledger/trial-balance`, { as: 'financeiro' }), 200, 'trial balance');
}

export const idemKey = (label) => `e2e-${label}-${randomUUID()}`;
