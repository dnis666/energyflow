import { get, post, COM, ENERGY, FIN } from '../lib/http.mjs';
import { assert, eq, expectStatus, poll } from '../lib/harness.mjs';
import { awaitInvoice, awaitTimeline, idemKey, invoiceDetail, leadToActiveContract, trialBalance } from '../lib/flows.mjs';

export const id = 's3';
export const title = 'Failed payment then successful retry (provider failure path)';

const COMPETENCE = '2026-11';

async function awaitCharge(chargeId, status, since) {
  return poll(`charge ${chargeId} ${status}`, async () => {
    const r = await get(`${FIN}/charges/${chargeId}`, { as: 'financeiro' });
    return r.status === 200 && r.body.status === status ? r.body : null;
  }, { since });
}

export async function run(sc) {
  const st = {};

  await sc.step('setup: fresh lead -> ACTIVE contract -> measurement -> OPEN invoice', async () => {
    Object.assign(st, await leadToActiveContract(sc, { scenario: 's3', volume: '250.000', price: '210.00', termMonths: 12 }));
    const t = performance.now();
    expectStatus(await post(`${ENERGY}/contracts/${st.contract.id}/measurements`, { competence: COMPETENCE, consumedMwh: '260.500' }, { as: 'trader' }), 201, 'measurement');
    const inv = await awaitInvoice(st.contract.id, COMPETENCE, st.customerId, t);
    sc.latency('energy.consumption.measured -> financial invoice', inv.ms);
    st.invoice = inv.value;
    eq(st.invoice.amount, '54705.00', 'invoice amount (260.500 within band x 210.00)');
    return { invoice: st.invoice.number, amount: st.invoice.amount };
  });

  await sc.step('PIX charge, provider simulates FAILED -> signed webhook marks charge FAILED', async () => {
    st.charge1 = expectStatus(await post(`${FIN}/invoices/${st.invoice.id}/charges`, { method: 'PIX' }, { as: 'financeiro', idem: idemKey('s3-c1') }), 201, 'charge 1');
    const sim = await post(`${FIN}/charges/${st.charge1.id}/simulate`, { outcome: 'FAILED', failureReason: 'SALDO_INSUFICIENTE' }, { as: 'financeiro', idem: idemKey('s3-sim1') });
    expectStatus(sim, 202, 'simulate FAILED');
    st.failedAt = performance.now();
    const c = await awaitCharge(st.charge1.id, 'FAILED', st.failedAt);
    sc.latency('provider simulate -> signed webhook applied (charge status)', c.ms);
    eq(c.value.failureReason, 'SALDO_INSUFICIENTE', 'failure reason');
    return { chargeId: st.charge1.id, status: c.value.status, propagationMs: Math.round(c.ms) };
  });

  await sc.step('invoice stays OPEN with no payment; failed attempt recorded; ledger untouched and balanced', async () => {
    const det = await invoiceDetail(st.invoice.id);
    eq(det.invoice.status, 'OPEN', 'invoice status after failure');
    eq(det.invoice.paidAmount, '0.00', 'paidAmount');
    eq(det.invoice.outstanding, st.invoice.amount, 'outstanding');
    eq(det.payments.length, 0, 'payments');
    const failed = det.attempts.filter((a) => a.status === 'FAILED');
    eq(failed.length, 1, 'failed attempts');
    eq((await trialBalance()).balanced, true, 'trial balance');
    return { attempts: det.attempts.map((a) => a.status) };
  });

  await sc.step('payment.failed reaches commercial: timeline PAYMENT_FAILED + snapshot failedPaymentCount', async () => {
    const tl = await awaitTimeline(st.customerId, (e) => e.type === 'PAYMENT_FAILED' && e.data?.invoiceId === st.invoice.id, 'PAYMENT_FAILED on timeline', st.failedAt);
    sc.latency('financial.payment.failed -> commercial timeline', tl.ms);
    const cust = expectStatus(await get(`${COM}/customers/${st.customerId}`, { as: 'cs' }), 200, 'customer');
    eq(cust.financialSnapshot.failedPaymentCount, 1, 'failedPaymentCount');
    eq(cust.financialSnapshot.openAmount, st.invoice.amount, 'openAmount still due');
    return { title: tl.value.title, propagationMs: Math.round(tl.ms) };
  });

  await sc.step('re-simulating the FAILED charge is rejected (charge is terminal)', async () => {
    const sim = await post(`${FIN}/charges/${st.charge1.id}/simulate`, { outcome: 'PAID' }, { as: 'financeiro', idem: idemKey('s3-sim1b') });
    assert([409, 422].includes(sim.status), `simulate on a FAILED charge should be rejected, got ${sim.status}`);
    const det = await invoiceDetail(st.invoice.id);
    eq(det.invoice.status, 'OPEN', 'invoice still OPEN');
    eq(det.payments.length, 0, 'still no payment');
    return { simulateOnFailedCharge: sim.status, problem: sim.body?.type ?? sim.body?.status };
  });

  await sc.step('successful retry: new PIX charge, provider simulates PAID -> invoice PAID, ledger balanced', async () => {
    st.charge2 = expectStatus(await post(`${FIN}/invoices/${st.invoice.id}/charges`, { method: 'PIX' }, { as: 'financeiro', idem: idemKey('s3-c2') }), 201, 'charge 2');
    expectStatus(await post(`${FIN}/charges/${st.charge2.id}/simulate`, { outcome: 'PAID' }, { as: 'financeiro', idem: idemKey('s3-sim2') }), 202, 'simulate PAID');
    st.paidAt = performance.now();
    const c = await awaitCharge(st.charge2.id, 'CONFIRMED', st.paidAt);
    sc.latency('provider simulate -> signed webhook applied (charge status)', c.ms);
    const det = await invoiceDetail(st.invoice.id);
    eq(det.invoice.status, 'PAID', 'invoice status after retry');
    eq(det.invoice.paidAmount, st.invoice.amount, 'paidAmount');
    eq(det.payments.length, 1, 'payments');
    eq((await trialBalance()).balanced, true, 'trial balance');
    return { attempts: det.attempts.map((a) => a.status), charges: det.charges.map((x) => x.status) };
  });

  await sc.step('commercial: PAYMENT_CONFIRMED after the failure; snapshot open amount cleared', async () => {
    const tl = await awaitTimeline(st.customerId, (e) => e.type === 'PAYMENT_CONFIRMED' && e.data?.invoiceId === st.invoice.id, 'PAYMENT_CONFIRMED on timeline', st.paidAt);
    sc.latency('financial.payment.confirmed -> commercial timeline', tl.ms);
    const cust = expectStatus(await get(`${COM}/customers/${st.customerId}`, { as: 'cs' }), 200, 'customer');
    eq(cust.financialSnapshot.openAmount, '0.00', 'openAmount');
    eq(cust.financialSnapshot.failedPaymentCount, 1, 'failedPaymentCount kept');
    return { snapshot: cust.financialSnapshot };
  });
}
