import { get, post, ENERGY, FIN } from '../lib/http.mjs';
import { D } from '../lib/decimal.mjs';
import { assert, eq, expectStatus, sleep } from '../lib/harness.mjs';
import { awaitInvoice, findInvoices, idemKey, invoiceDetail, leadToActiveContract, sendWebhook, trialBalance, webhookBody } from '../lib/flows.mjs';

export const id = 's2';
export const title = 'Duplicate events and idempotency (measurement, webhook, Idempotency-Key)';

const COMPETENCE = '2026-11';
const CONSUMED = '432.100'; // below the band of 500 +/- 10% -> take-or-pay, billable = min = 450.000

export async function run(sc) {
  const st = {};

  await sc.step('setup: fresh lead -> signed opportunity -> ACTIVE contract (trader approval, below threshold)', async () => {
    Object.assign(st, await leadToActiveContract(sc, { scenario: 's2', volume: '500.000', price: '180.00', termMonths: 12, startDate: '2026-10-01' }));
    return { contractId: st.contract.id, code: st.contract.code, totalValueBrl: st.contract.totalValueBrl };
  });

  await sc.step('measurement: first POST 201, identical replay 200 with the same measurement id', async () => {
    const body = { competence: COMPETENCE, consumedMwh: CONSUMED };
    const r1 = await post(`${ENERGY}/contracts/${st.contract.id}/measurements`, body, { as: 'trader' });
    st.measuredAt = performance.now();
    const m1 = expectStatus(r1, 201, 'first measurement');
    eq(m1.billableMwh, D.clamp(CONSUMED, m1.minMwh, m1.maxMwh), 'billable clamped (below band -> min, take-or-pay)');
    eq(m1.billableMwh, '450.000', 'billable = 500 x 0.9');
    const r2 = await post(`${ENERGY}/contracts/${st.contract.id}/measurements`, body, { as: 'trader' });
    const m2 = expectStatus(r2, 200, 'replayed measurement');
    eq(m2.id, m1.id, 'replay returns the same measurement');
    const r3 = await post(`${ENERGY}/contracts/${st.contract.id}/measurements`, { competence: COMPETENCE, consumedMwh: '432.101' }, { as: 'trader' });
    expectStatus(r3, 409, 'different value for the same competence');
    assert(String(r3.body?.type).endsWith('/duplicate-measurement'), `409 type should be duplicate-measurement, got ${r3.body?.type}`);
    st.measurement = m1;
    return { measurementId: m1.id, billable: m1.billableMwh };
  });

  await sc.step('financial: exactly one invoice for the competence (replay did not double-bill)', async () => {
    const inv = await awaitInvoice(st.contract.id, COMPETENCE, st.customerId, st.measuredAt);
    sc.latency('energy.consumption.measured -> financial invoice', inv.ms);
    st.invoice = inv.value;
    eq(st.invoice.amount, D.mul(st.measurement.billableMwh, '180.00', 2), 'invoice amount');
    await sleep(3000); // give a (wrong) second event time to arrive
    const list = await findInvoices(st.contract.id, COMPETENCE, st.customerId);
    eq(list.length, 1, 'invoices for contract/competence');
    const consumption = expectStatus(await get(`${ENERGY}/contracts/${st.contract.id}/consumption`, { as: 'trader' }), 200, 'contract consumption');
    eq(consumption.filter((c) => c.competence === COMPETENCE).length, 1, 'measurements for competence in trading');
    return { invoice: st.invoice.number, amount: st.invoice.amount };
  });

  await sc.step('charge: same Idempotency-Key + same body -> replayed response (same charge, Idempotent-Replayed: true)', async () => {
    st.key = idemKey('s2-charge');
    const r1 = await post(`${FIN}/invoices/${st.invoice.id}/charges`, { method: 'PIX' }, { as: 'financeiro', idem: st.key });
    st.charge = expectStatus(r1, 201, 'first charge');
    const r2 = await post(`${FIN}/invoices/${st.invoice.id}/charges`, { method: 'PIX' }, { as: 'financeiro', idem: st.key });
    expectStatus(r2, 201, 'replayed charge');
    eq(r2.headers.get('idempotent-replayed'), 'true', 'Idempotent-Replayed header');
    eq(r2.body.id, st.charge.id, 'replayed charge id');
    eq(r2.text, r1.text, 'replayed body is byte-identical');
    const det = await invoiceDetail(st.invoice.id);
    eq(det.charges.length, 1, 'charges on invoice after replay');
    return { chargeId: st.charge.id };
  });

  await sc.step('charge: same Idempotency-Key + different body -> 422 idempotency-key-reused, nothing created', async () => {
    const r = await post(`${FIN}/invoices/${st.invoice.id}/charges`, { method: 'BOLETO' }, { as: 'financeiro', idem: st.key });
    expectStatus(r, 422, 'reused key with different body');
    assert(String(r.body?.type).includes('idempotency'), `problem type should mention idempotency, got ${r.body?.type}`);
    const missing = await post(`${FIN}/invoices/${st.invoice.id}/charges`, { method: 'PIX' }, { as: 'financeiro' });
    expectStatus(missing, 400, 'charge without Idempotency-Key');
    const det = await invoiceDetail(st.invoice.id);
    eq(det.charges.length, 1, 'charges on invoice after rejected requests');
    return { type: r.body.type };
  });

  await sc.step('webhook: same provider event delivered twice sequentially -> CONFIRMED then DUPLICATE, single payment', async () => {
    st.body = webhookBody({ providerReference: st.charge.providerReference, amount: st.invoice.amount });
    const r1 = await sendWebhook(st.body);
    eq(expectStatus(r1, 200, 'first webhook').outcome, 'CONFIRMED', 'first outcome');
    const r2 = await sendWebhook(st.body);
    eq(expectStatus(r2, 200, 'duplicate webhook').outcome, 'DUPLICATE', 'second outcome');
    const det = await invoiceDetail(st.invoice.id);
    eq(det.payments.length, 1, 'payments after duplicate webhook');
    eq(det.invoice.paidAmount, st.invoice.amount, 'paidAmount not doubled');
    eq(det.invoice.status, 'PAID', 'invoice status');
    return { outcomes: [r1.body.outcome, r2.body.outcome] };
  });

  await sc.step('webhook: same event x5 in parallel + a new event id for the same charge -> still one payment', async () => {
    const results = await Promise.all(Array.from({ length: 5 }, () => sendWebhook(st.body)));
    const outcomes = results.map((r) => `${r.status}:${r.body?.outcome ?? r.body?.type ?? r.text.slice(0, 60)}`);
    assert(results.every((r) => r.status === 200 && r.body?.outcome === 'DUPLICATE'), `parallel replays: ${outcomes.join(', ')}`);
    const other = await sendWebhook(webhookBody({ providerReference: st.charge.providerReference, amount: st.invoice.amount }));
    eq(expectStatus(other, 200, 'new event id for confirmed charge').outcome, 'IGNORED_CONFIRMED', 'outcome for a second distinct event');
    const pays = expectStatus(await get(`${FIN}/payments?invoiceId=${st.invoice.id}`, { as: 'financeiro' }), 200, 'payments');
    eq(pays.total, 1, 'payments total');
    const tb = await trialBalance();
    eq(tb.balanced, true, 'ledger balanced');
    return { parallel: outcomes, distinctEvent: other.body.outcome };
  });

  await sc.step('webhook: concurrent first delivery of a fresh event (x6 parallel, invoice 2026-10) -> exactly one CONFIRMED', async () => {
    const open = await post(`${ENERGY}/contracts/${st.contract.id}/measurements`, { competence: '2026-12', consumedMwh: '500.000' }, { as: 'trader' });
    expectStatus(open, 422, 'measurement of the still-open month 2026-12');
    const t = performance.now();
    expectStatus(await post(`${ENERGY}/contracts/${st.contract.id}/measurements`, { competence: '2026-10', consumedMwh: '500.000' }, { as: 'trader' }), 201, 'measurement 2026-10');
    const inv = await awaitInvoice(st.contract.id, '2026-10', st.customerId, t);
    sc.latency('energy.consumption.measured -> financial invoice', inv.ms);
    st.invoice2 = inv.value;
    eq(st.invoice2.amount, '90000.00', 'invoice 2026-10 amount (500.000 x 180.00)');
    const ch = expectStatus(await post(`${FIN}/invoices/${st.invoice2.id}/charges`, { method: 'PIX' }, { as: 'financeiro', idem: idemKey('s2-charge2') }), 201, 'charge 2');
    const body = webhookBody({ providerReference: ch.providerReference, amount: st.invoice2.amount });
    const results = await Promise.all(Array.from({ length: 6 }, () => sendWebhook(body)));
    const outcomes = results.map((r) => `${r.status}:${r.body?.outcome ?? r.body?.type ?? r.text.slice(0, 80)}`);
    const confirmed = results.filter((r) => r.body?.outcome === 'CONFIRMED').length;
    const det = await invoiceDetail(st.invoice2.id);
    eq(det.payments.length, 1, `payments after concurrent delivery (outcomes ${outcomes.join(', ')})`);
    eq(det.invoice.paidAmount, st.invoice2.amount, 'paidAmount');
    eq(confirmed, 1, `CONFIRMED outcomes (all: ${outcomes.join(', ')})`);
    const non200 = results.filter((r) => r.status !== 200);
    if (non200.length) sc.note(`concurrent webhook deliveries answered non-200: ${outcomes.join(', ')} (a real PSP would retry 409/5xx)`);
    eq((await trialBalance()).balanced, true, 'ledger balanced');
    return { outcomes };
  });
}
