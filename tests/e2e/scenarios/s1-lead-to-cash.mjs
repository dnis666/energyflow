import { get, post, decodeJwt, token, COM, ENERGY, FIN } from '../lib/http.mjs';
import { D } from '../lib/decimal.mjs';
import { assert, eq, expectStatus, poll } from '../lib/harness.mjs';
import {
  awaitBillingSchedule,
  awaitInvoice,
  awaitTimeline,
  awaitTradingContract,
  createQualifiedOpportunity,
  idemKey,
  invoiceDetail,
  sendWebhook,
  signOpportunity,
  signWebhook,
  timeline,
  trialBalance,
  uniqueName,
  webhookBody,
} from '../lib/flows.mjs';

export const id = 's1';
export const title = 'Happy path lead-to-cash (10 critical workflows)';

const VOLUME = '1000.000';
const PRICE = '250.00';
const TERM = 24; // 1000 x 250 x 24 = 6,000,000.00 > 5,000,000.00 executive threshold
const START = '2026-11-01';
const COMPETENCE = '2026-11';
const CONSUMED = '1163.457'; // above the 10% band -> billable clamped to the upper limit

const isoDay = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

async function kpis() {
  const fin = expectStatus(await get(`${FIN}/dashboard?from=2026-01&to=2026-12`, { as: 'financeiro' }), 200, 'financial dashboard');
  const energy = expectStatus(await get(`${ENERGY}/dashboard?from=${COMPETENCE}&to=${COMPETENCE}`, { as: 'trader' }), 200, 'energy dashboard');
  const growth = expectStatus(await get(`${COM}/growth/metrics?from=2026-12-01&to=2026-12-31`, { as: 'executivo' }), 200, 'growth metrics');
  const forecast = expectStatus(await get(`${COM}/growth/revenue-forecast?months=6`, { as: 'executivo' }), 200, 'revenue forecast');
  const month = energy.months.find((m) => m.competence === COMPETENCE);
  assert(month, `energy dashboard has no ${COMPETENCE} line`);
  return {
    fin: fin.kpis,
    finDec: fin.monthly.find((m) => m.month === '2026-12') ?? { revenueRecognized: '0.00', invoiced: '0.00', received: '0.00' },
    energy: month,
    growth,
    forecast,
  };
}

export async function run(sc, shared) {
  const st = {};
  const vendedorSub = decodeJwt(await token('vendedor')).sub;
  const executivoSub = decodeJwt(await token('executivo')).sub;

  await sc.step('capture dashboard KPIs before (financial, energy, commercial growth)', async () => {
    st.before = await kpis();
    return { revenueRecognized: st.before.fin.revenueRecognized, energyRevenue2026_11: st.before.energy.revenueBrl, won2026_12: st.before.growth.winRate.won };
  });

  await sc.step('W1 commercial: lead created and qualified (opportunity QUALIFIED_LEAD)', async () => {
    st.companyName = uniqueName('s1');
    const r = await createQualifiedOpportunity({ companyName: st.companyName, monthlyMwh: VOLUME });
    Object.assign(st, r);
    eq(r.opp.ownerId, vendedorSub, 'opportunity owner');
    return { leadId: r.lead.id, opportunityId: r.opp.id };
  });

  await sc.step('W2 commercial: opportunity CONTACT_ESTABLISHED -> PROPOSAL -> NEGOTIATION -> CONTRACT_SIGNED', async () => {
    const signed = await signOpportunity(st.opp, { monthlyVolumeMwh: VOLUME, proposedPriceBrlMwh: PRICE, termMonths: TERM, startDate: START });
    st.opp = signed.opp;
    st.signedAt = signed.signedAt;
    st.customerId = signed.opp.customerId;
    eq(st.opp.estimatedValueBrl, D.mul(D.mul(VOLUME, PRICE), String(TERM), 2), 'estimatedValueBrl = volume x price x term');
    const history = expectStatus(await get(`${COM}/opportunities/${st.opp.id}/history`, { as: 'vendedor' }), 200, 'opportunity history');
    const toStages = history.map((h) => h.toStage);
    for (const s of ['QUALIFIED_LEAD', 'CONTACT_ESTABLISHED', 'PROPOSAL', 'NEGOTIATION', 'CONTRACT_SIGNED']) assert(toStages.includes(s), `history misses ${s}`);
    const lead = expectStatus(await get(`${COM}/leads/${st.lead.id}`, { as: 'vendedor' }), 200, 'lead after win');
    eq(lead.status, 'CONVERTED', 'lead status after CONTRACT_SIGNED');
    return { customerId: st.customerId, estimatedValueBrl: st.opp.estimatedValueBrl };
  });

  await sc.step('W3 trading: contract PENDING_APPROVAL created from opportunity.won with the opportunityId', async () => {
    const c = await awaitTradingContract(st.opp.id, st.customerId, st.signedAt);
    sc.latency('commercial.opportunity.won -> trading contract PENDING_APPROVAL', c.ms);
    st.contract = c.value;
    eq(st.contract.status, 'PENDING_APPROVAL', 'contract status');
    eq(st.contract.type, 'SALE', 'contract type');
    eq(st.contract.originOpportunityId, st.opp.id, 'originOpportunityId');
    eq(st.contract.customerId, st.customerId, 'customerId (same id across contexts)');
    eq(st.contract.counterpartyDocument, st.cnpj, 'counterparty CNPJ');
    eq(st.contract.createdBy, vendedorSub, 'createdBy = opportunity owner');
    eq(st.contract.monthlyVolumeMwh, VOLUME, 'monthlyVolumeMwh');
    eq(st.contract.priceBrlMwh, PRICE, 'priceBrlMwh');
    eq(st.contract.flexibilityPct, '10.00', 'default flexibilityPct');
    eq(st.contract.startDate, START, 'startDate');
    eq(st.contract.endDate, '2028-10-31', 'endDate = start + term - 1 day');
    eq(st.contract.totalValueBrl, D.mul(D.mul(VOLUME, PRICE), String(TERM), 2), 'totalValueBrl');
    return { contractId: st.contract.id, code: st.contract.code, propagationMs: Math.round(c.ms) };
  });

  await sc.step('W4 trading: approval respects role + executive threshold (vendedor 403, trader 403 approval-required, executivo 200)', async () => {
    const byRep = await post(`${ENERGY}/contracts/${st.contract.id}/approve`, undefined, { as: 'vendedor' });
    expectStatus(byRep, 403, 'vendedor approve');
    const byTrader = await post(`${ENERGY}/contracts/${st.contract.id}/approve`, undefined, { as: 'trader' });
    expectStatus(byTrader, 403, 'trader approve above threshold');
    assert(String(byTrader.body?.type).endsWith('/approval-required'), `trader rejection type should be approval-required, got ${byTrader.body?.type}`);
    const still = expectStatus(await get(`${ENERGY}/contracts/${st.contract.id}`, { as: 'trader' }), 200, 'contract after refused approvals');
    eq(still.status, 'PENDING_APPROVAL', 'status unchanged after refused approvals');
    const res = await post(`${ENERGY}/contracts/${st.contract.id}/approve`, undefined, { as: 'executivo' });
    st.approvedAt = performance.now();
    const c = expectStatus(res, 200, 'executivo approve');
    eq(c.status, 'ACTIVE', 'status after approval (start date already reached)');
    eq(c.approvedBy, executivoSub, 'approvedBy');
    assert(c.approvedBy !== c.createdBy, 'four-eyes: approver must differ from creator');
    st.contract = c;
    return { approvedBy: 'executivo', status: c.status };
  });

  await sc.step('W5 financial: billing schedule created for the contract (one row per competence)', async () => {
    const r = await awaitBillingSchedule(st.contract.id, st.approvedAt);
    sc.latency('energy.contract.activated -> financial billing schedule', r.ms);
    const rows = r.value.items;
    eq(r.value.total, TERM, 'schedule rows');
    const comps = rows.map((x) => x.competence).sort();
    eq(comps[0], '2026-11', 'first competence');
    eq(comps.at(-1), '2028-10', 'last competence');
    for (const row of rows) {
      eq(row.expectedAmount, D.mul(VOLUME, PRICE, 2), `expectedAmount ${row.competence}`);
      eq(row.customerId, st.customerId, 'schedule customerId');
    }
    st.scheduleRow = rows.find((x) => x.competence === COMPETENCE);
    eq(st.scheduleRow.status, 'PENDING', `schedule ${COMPETENCE} status before measurement`);
    eq(st.scheduleRow.plannedIssueDate, '2026-12-10', 'planned issue date (billing day 10 of M+1)');
    return { rows: r.value.total, covers: `${comps[0]}..${comps.at(-1)}`, propagationMs: Math.round(r.ms) };
  });

  await sc.step('commercial: contract activation reaches opportunity + customer timeline (onboarding)', async () => {
    const tl = await awaitTimeline(st.customerId, (e) => e.type === 'CONTRACT_ACTIVATED' && e.referenceId === st.contract.id, 'CONTRACT_ACTIVATED on timeline', st.approvedAt);
    sc.latency('energy.contract.activated -> commercial timeline', tl.ms);
    const opp = expectStatus(await get(`${COM}/opportunities/${st.opp.id}`, { as: 'vendedor' }), 200, 'opportunity after activation');
    eq(opp.contractId, st.contract.id, 'opportunity.contractId');
    const items = await timeline(st.customerId);
    assert(items.some((e) => e.type === 'ONBOARDING_STARTED'), 'ONBOARDING_STARTED missing on timeline');
    return { propagationMs: Math.round(tl.ms) };
  });

  await sc.step(`W6 trading: close measurement ${COMPETENCE} (consumed ${CONSUMED}); billable clamped to flex band`, async () => {
    const res = await post(`${ENERGY}/contracts/${st.contract.id}/measurements`, { competence: COMPETENCE, consumedMwh: CONSUMED }, { as: 'trader' });
    st.measuredAt = performance.now();
    const m = expectStatus(res, 201, 'create measurement');
    const flex = D.mul(st.contract.flexibilityPct, '0.01');
    const min = D.mul(VOLUME, D.sub('1', flex), 3);
    const max = D.mul(VOLUME, D.add('1', flex), 3);
    const billable = D.clamp(CONSUMED, min, max);
    const deviation = D.sub(CONSUMED, VOLUME, 3);
    eq(m.contractedMwh, VOLUME, 'contractedMwh');
    eq(m.minMwh, min, 'minMwh = contracted x (1 - flex)');
    eq(m.maxMwh, max, 'maxMwh = contracted x (1 + flex)');
    eq(m.billableMwh, billable, 'billableMwh = clamp(consumed, min, max)');
    eq(m.deviationMwh, deviation, 'deviationMwh');
    eq(m.deviationPct, D.div(D.mul(deviation, '100'), VOLUME, 2), 'deviationPct');
    eq(m.outsideBandMwh, D.sub(CONSUMED, billable, 3), 'outsideBandMwh = consumed - billable');
    eq(m.priceBrlMwh, PRICE, 'measurement price');
    st.measurement = m;
    st.expectedAmount = D.mul(billable, PRICE, 2);
    return { min, max, billable, outside: m.outsideBandMwh, expectedInvoice: st.expectedAmount };
  });

  await sc.step('W7 financial: invoice issued from consumption.measured with the clamped amount; revenue posted to ledger', async () => {
    const r = await awaitInvoice(st.contract.id, COMPETENCE, st.customerId, st.measuredAt);
    sc.latency('energy.consumption.measured -> financial invoice', r.ms);
    st.invoice = r.value;
    st.invoiceSeenAt = performance.now();
    eq(st.invoice.amount, st.expectedAmount, 'invoice amount = billable x price');
    eq(st.invoice.status, 'OPEN', 'invoice status');
    eq(st.invoice.kind, 'ENERGY', 'invoice kind');
    eq(st.invoice.source, 'EVENT', 'invoice source');
    const det = await invoiceDetail(st.invoice.id);
    eq(det.items.length, 1, 'invoice items');
    eq(det.items[0].quantityMwh, st.measurement.billableMwh, 'item quantity = billable');
    eq(det.items[0].unitPriceBrlMwh, PRICE, 'item unit price');
    const sched = expectStatus(await get(`${FIN}/billing-schedule?contractId=${st.contract.id}&size=200`, { as: 'financeiro' }), 200, 'schedule after invoice');
    const row = sched.items.find((x) => x.competence === COMPETENCE);
    eq(row.status, 'INVOICED', 'schedule row status');
    eq(row.invoiceId, st.invoice.id, 'schedule row invoiceId');
    const entries = expectStatus(await get(`${FIN}/ledger/entries?size=200&sort=postedAt,desc`, { as: 'financeiro' }), 200, 'ledger entries');
    const e = entries.items.find((x) => x.sourceId === st.invoice.id);
    assert(e, 'no ledger entry for the invoice');
    const dr = e.lines.find((l) => l.side === 'D');
    const cr = e.lines.find((l) => l.side === 'C');
    eq(`${dr.account}/${cr.account}`, '1.1.02/3.1.01', 'invoice posting DR receivables / CR energy revenue');
    eq(dr.amount, st.expectedAmount, 'receivable debit');
    eq(cr.amount, st.expectedAmount, 'revenue credit');
    st.revenueEntry = e;
    return { invoice: st.invoice.number, amount: st.invoice.amount, ledgerEntry: `${e.sourceType} ${e.id}`, propagationMs: Math.round(r.ms) };
  });

  await sc.step('commercial: customer timeline shows INVOICE_ISSUED and the financial snapshot reflects the open amount', async () => {
    const tl = await awaitTimeline(st.customerId, (e) => e.type === 'INVOICE_ISSUED' && e.referenceId === st.invoice.id, 'INVOICE_ISSUED on timeline', st.invoiceSeenAt);
    sc.latency('financial.invoice.issued -> commercial timeline', tl.ms);
    sc.latency('energy.consumption.measured -> commercial timeline INVOICE_ISSUED (2 hops)', performance.now() - st.measuredAt);
    eq(tl.value.data.amount, st.expectedAmount, 'timeline amount');
    const cust = expectStatus(await get(`${COM}/customers/${st.customerId}`, { as: 'cs' }), 200, 'commercial customer');
    eq(cust.financialSnapshot?.openAmount, st.expectedAmount, 'snapshot openAmount');
    eq(cust.financialSnapshot?.invoiceCount, 1, 'snapshot invoiceCount');
    return { propagationMs: Math.round(tl.ms) };
  });

  await sc.step('W8 financial: PIX charge with Idempotency-Key (replay returns the stored response)', async () => {
    st.chargeKey = idemKey('s1-charge');
    const r1 = await post(`${FIN}/invoices/${st.invoice.id}/charges`, { method: 'PIX' }, { as: 'financeiro', idem: st.chargeKey });
    st.charge = expectStatus(r1, 201, 'create charge');
    eq(st.charge.status, 'PENDING', 'charge status');
    eq(st.charge.amount, st.expectedAmount, 'charge amount defaults to outstanding');
    assert(/^PSP-/.test(st.charge.providerReference), 'providerReference format');
    const r2 = await post(`${FIN}/invoices/${st.invoice.id}/charges`, { method: 'PIX' }, { as: 'financeiro', idem: st.chargeKey });
    expectStatus(r2, 201, 'replayed charge');
    eq(r2.headers.get('idempotent-replayed'), 'true', 'Idempotent-Replayed header');
    eq(r2.body.id, st.charge.id, 'replayed charge id');
    return { chargeId: st.charge.id, providerReference: st.charge.providerReference };
  });

  await sc.step('W9 provider webhook: bad signature 401, signed CHARGE_PAID confirms; invoice PAID', async () => {
    const body = webhookBody({ providerReference: st.charge.providerReference, amount: st.expectedAmount });
    const bad = await sendWebhook(body, signWebhook(body, 'wrong-secret'));
    expectStatus(bad, 401, 'webhook with bad signature');
    const unsigned = await sendWebhook(body, '');
    expectStatus(unsigned, 401, 'webhook without signature');
    const before = await invoiceDetail(st.invoice.id);
    eq(before.invoice.status, 'OPEN', 'invoice untouched by rejected webhooks');
    const t0 = performance.now();
    const ok = await sendWebhook(body);
    expectStatus(ok, 200, 'signed webhook');
    eq(ok.body.outcome, 'CONFIRMED', 'webhook outcome');
    st.paidAt = performance.now();
    const det = await invoiceDetail(st.invoice.id);
    eq(det.invoice.status, 'PAID', 'invoice status after payment');
    eq(det.invoice.paidAmount, st.expectedAmount, 'paidAmount');
    eq(det.invoice.outstanding, '0.00', 'outstanding');
    eq(det.payments.length, 1, 'payments on invoice');
    eq(det.charges.find((c) => c.id === st.charge.id)?.status, 'CONFIRMED', 'charge status');
    st.payment = det.payments[0];
    eq(st.payment.providerReference, st.charge.providerReference, 'payment provider reference');
    sc.latency('webhook -> invoice PAID (synchronous)', st.paidAt - t0);
    return { paymentId: st.payment.id, fee: st.payment.feeAmount };
  });

  await sc.step('financial: ledger balanced (trial balance nets to zero) and payment/fee postings exist', async () => {
    const tb = await trialBalance();
    eq(tb.balanced, true, 'trial balance balanced flag');
    eq(tb.totalDebits, tb.totalCredits, 'total debits = total credits');
    const net = tb.accounts.reduce((acc, a) => D.add(acc, D.sub(a.debits, a.credits)), '0.00');
    eq(D.scale(net, 2), '0.00', 'sum(debits - credits) over accounts');
    const entries = expectStatus(await get(`${FIN}/ledger/entries?size=200&sort=postedAt,desc`, { as: 'financeiro' }), 200, 'ledger entries');
    const mine = entries.items.filter((e) => e.sourceId === st.payment.id);
    const received = mine.find((e) => e.lines.some((l) => l.account === '1.1.02' && l.side === 'C'));
    assert(received, 'payment posting (DR cash / CR receivables) missing');
    eq(received.totalDebits, st.expectedAmount, 'payment posting amount');
    for (const e of mine) eq(e.totalDebits, e.totalCredits, `entry ${e.sourceType} balanced`);
    if (D.cmp(st.payment.feeAmount, '0') > 0) {
      const fee = mine.find((e) => e.lines.some((l) => l.account === '4.2.01' && l.side === 'D'));
      assert(fee, 'bank fee posting missing');
      eq(fee.totalDebits, st.payment.feeAmount, 'fee posting amount');
    }
    return { totalDebits: tb.totalDebits, totalCredits: tb.totalCredits, entriesForPayment: mine.map((e) => e.sourceType) };
  });

  await sc.step('W10 reconciliation: imported provider statement matches the payment', async () => {
    const paidAt = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    const res = await post(
      `${FIN}/reconciliation/statements`,
      { periodFrom: isoDay(-1), periodTo: isoDay(1), lines: [{ providerReference: st.payment.providerReference, amount: st.payment.amount, paidAt: st.payment.paidAt ?? paidAt }] },
      { as: 'financeiro', idem: idemKey('s1-stmt') },
    );
    const stmt = expectStatus(res, 201, 'import statement');
    const statementId = stmt.statementId ?? stmt.id;
    assert(statementId, 'statement id missing');
    const items = expectStatus(await get(`${FIN}/reconciliation/statements/${statementId}?size=200&result=MATCHED`, { as: 'financeiro' }), 200, 'statement items');
    const list = items.items?.items ?? items.items ?? [];
    const mine = list.find((i) => i.providerReference === st.payment.providerReference);
    assert(mine, `payment ${st.payment.providerReference} not MATCHED in statement ${statementId}`);
    eq(mine.ledgerAmount, st.expectedAmount, 'ledger amount');
    eq(mine.providerAmount, st.expectedAmount, 'provider amount');
    const pays = expectStatus(await get(`${FIN}/payments?invoiceId=${st.invoice.id}`, { as: 'financeiro' }), 200, 'payments');
    eq(pays.items[0].reconciled, true, 'payment reconciled flag');
    st.statementId = statementId;
    return { statementId, summary: stmt.summary };
  });

  await sc.step('reconciliation: simulated provider statement run includes the payment', async () => {
    const res = await post(`${FIN}/reconciliation/statements/simulate`, { periodFrom: isoDay(-1), periodTo: isoDay(1) }, { as: 'financeiro', idem: idemKey('s1-stmt-sim') });
    const stmt = expectStatus(res, [200, 201], 'simulate statement');
    const statementId = stmt.statementId ?? stmt.id;
    const items = expectStatus(await get(`${FIN}/reconciliation/statements/${statementId}?size=200`, { as: 'financeiro' }), 200, 'simulated statement items');
    const list = items.items?.items ?? items.items ?? [];
    let mine = list.find((i) => i.providerReference === st.payment.providerReference);
    if (!mine && items.total > list.length) {
      for (let page = 1; !mine && page * 200 < items.total; page++) {
        const more = expectStatus(await get(`${FIN}/reconciliation/statements/${statementId}?size=200&page=${page}`, { as: 'financeiro' }), 200, 'statement page');
        mine = (more.items?.items ?? more.items ?? []).find((i) => i.providerReference === st.payment.providerReference);
      }
    }
    assert(mine, 'payment absent from the simulated reconciliation run');
    assert(['MATCHED', 'MISSING_AT_PROVIDER', 'AMOUNT_MISMATCH'].includes(mine.result), `unexpected classification ${mine.result}`);
    return { statementId, classification: mine.result, summary: stmt.summary, note: 'the simulator deliberately drops every 23rd and alters every 31st payment' };
  });

  await sc.step('commercial: timeline PAYMENT_CONFIRMED and health snapshot shows the on-time payment', async () => {
    const tl = await awaitTimeline(st.customerId, (e) => e.type === 'PAYMENT_CONFIRMED' && e.data?.invoiceId === st.invoice.id, 'PAYMENT_CONFIRMED on timeline', st.paidAt);
    sc.latency('financial.payment.confirmed -> commercial timeline', tl.ms);
    eq(tl.value.data.invoiceStatus, 'PAID', 'timeline invoiceStatus');
    const cust = expectStatus(await get(`${COM}/customers/${st.customerId}`, { as: 'cs' }), 200, 'commercial customer');
    eq(cust.financialSnapshot.openAmount, '0.00', 'snapshot openAmount after payment');
    eq(cust.financialSnapshot.onTimePaymentCount, 1, 'snapshot onTimePaymentCount');
    eq(cust.financialSnapshot.overdueAmount, '0.00', 'snapshot overdueAmount');
    const health = expectStatus(await get(`${COM}/customers/${st.customerId}/health`, { as: 'cs' }), 200, 'customer health');
    const payment = health.components.find((c) => c.name === 'payment');
    eq(payment?.score, 100, 'health payment component score');
    return { healthScore: health.score, band: health.band, paymentDetail: payment.detail, propagationMs: Math.round(tl.ms) };
  });

  await sc.step('observability: event/audit timestamps are ordered across contexts (soft)', async () => {
    const audit = expectStatus(await get(`${ENERGY}/contracts/${st.contract.id}/audit`, { as: 'auditor' }), 200, 'contract audit');
    const items = await timeline(st.customerId);
    const activated = items.find((e) => e.type === 'CONTRACT_ACTIVATED')?.occurredAt;
    const issued = items.find((e) => e.type === 'INVOICE_ISSUED')?.occurredAt;
    const stamps = [st.contract.createdAt, st.contract.approvedAt, st.contract.activatedAt, st.measurement.createdAt, ...audit.map((x) => x.occurredAt)];
    const frozen = new Set(stamps).size === 1;
    if (frozen) {
      sc.finding({
        title: 'energy-trading-service clock is frozen when REFERENCE_DATE is set',
        detail: `contract ${st.contract.code}: createdAt, approvedAt, activatedAt, measurement.createdAt and every audit occurredAt are all ${stamps[0]} (ClockConfig uses Clock.fixed at 12:00 of REFERENCE_DATE). Event occurredAt is frozen too, so the commercial timeline shows CONTRACT_ACTIVATED at ${activated} while INVOICE_ISSUED (financial, real clock) is at ${issued}; the trading audit trail and outbox (ordered by created_at) lose ordering. Other services use the real clock (commercial growth referenceDate is the wall-clock date).`,
      });
    }
    assert(!frozen, `all trading timestamps equal ${stamps[0]}`);
    return { contractCreatedAt: st.contract.createdAt, approvedAt: st.contract.approvedAt, timelineActivated: activated, timelineInvoiceIssued: issued };
  }, { soft: true });

  await sc.step('dashboards: financial, energy and commercial growth KPIs move by exactly the expected deltas', async () => {
    const after = await poll('dashboards reflect the run', async () => {
      const k = await kpis();
      return D.eq(D.sub(k.fin.received, st.before.fin.received), st.expectedAmount) ? k : null;
    }, { timeoutMs: 15_000 });
    const a = after.value;
    const b = st.before;
    const fee = st.payment.feeAmount;
    const deltas = {
      'financial.revenueRecognized': [D.sub(a.fin.revenueRecognized, b.fin.revenueRecognized), st.expectedAmount],
      'financial.monthly[2026-12].invoiced': [D.sub(a.finDec.invoiced, b.finDec.invoiced), st.expectedAmount],
      'financial.received': [D.sub(a.fin.received, b.fin.received), st.expectedAmount],
      'financial.arOutstanding': [D.sub(a.fin.arOutstanding, b.fin.arOutstanding), '0.00'],
      'financial.cashPosition': [D.sub(a.fin.cashPosition, b.fin.cashPosition), D.sub(st.expectedAmount, fee)],
      'energy[2026-11].contractedSoldMwh': [D.sub(a.energy.contractedSoldMwh, b.energy.contractedSoldMwh), VOLUME],
      'energy[2026-11].consumedMwh': [D.sub(a.energy.consumedMwh, b.energy.consumedMwh), CONSUMED],
      'energy[2026-11].billableMwh': [D.sub(a.energy.billableMwh, b.energy.billableMwh), st.measurement.billableMwh],
      'energy[2026-11].revenueBrl': [D.sub(a.energy.revenueBrl, b.energy.revenueBrl), st.expectedAmount],
      'commercial.growth[2026-12].winRate.won': [String(a.growth.winRate.won - b.growth.winRate.won), '1'],
      'commercial.growth[2026-12].leadConversion.leads': [String(a.growth.leadConversion.leads - b.growth.leadConversion.leads), '1'],
      'commercial.growth[2026-12].leadConversion.converted': [String(a.growth.leadConversion.converted - b.growth.leadConversion.converted), '1'],
    };
    a.forecast.months.forEach((m, i) => {
      const bm = b.forecast.months[i];
      eq(m.competence, bm.competence, 'forecast month alignment');
      deltas[`commercial.forecast[${m.competence}].recurringBrl`] = [D.sub(m.recurringBrl, bm.recurringBrl), D.mul(VOLUME, PRICE, 2)];
    });
    const mismatches = Object.entries(deltas).filter(([, [got, exp]]) => !D.eq(got, exp));
    st.deltas = Object.fromEntries(Object.entries(deltas).map(([k, [got, exp]]) => [k, { before: undefined, delta: got, expected: exp }]));
    sc.note(`KPI deltas: ${Object.entries(deltas).map(([k, [got]]) => `${k}=${got}`).join('; ')}`);
    assert(!mismatches.length, `KPI delta mismatch: ${mismatches.map(([k, [got, exp]]) => `${k} got ${got} expected ${exp}`).join('; ')}`);
    return Object.fromEntries(Object.entries(deltas).map(([k, [got]]) => [k, got]));
  });

  shared.s1 = {
    companyName: st.companyName,
    customerId: st.customerId,
    leadId: st.lead.id,
    opportunityId: st.opp.id,
    contractId: st.contract.id,
    contractCode: st.contract.code,
    invoiceId: st.invoice.id,
    invoiceNumber: st.invoice.number,
    chargeId: st.charge.id,
    paymentId: st.payment.id,
    cnpj: st.cnpj,
  };
}
