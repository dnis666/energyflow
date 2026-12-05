import { gatewayStats, get, post, ENERGY, FIN, INTEL } from '../lib/http.mjs';
import { D } from '../lib/decimal.mjs';
import { config } from '../lib/config.mjs';
import { assert, eq, expectStatus, poll, sleep } from '../lib/harness.mjs';
import { awaitInvoice, awaitTimeline, leadToActiveContract, trialBalance } from '../lib/flows.mjs';
import { financialPids, financialReady, startFinancial, stopFinancial, waitFinancialReady } from '../lib/services.mjs';

export const id = 's4';
export const title = 'Interrupted workflow: financial-service down during approval + measurement';

const COMPETENCE = '2026-11';

export async function run(sc) {
  const st = {};
  try {
    await sc.step('setup: fresh lead -> signed opportunity -> contract PENDING_APPROVAL (financial still up)', async () => {
      Object.assign(st, await leadToActiveContract(sc, { scenario: 's4', volume: '400.000', price: '230.00', termMonths: 6, approver: null }));
      eq(await financialReady(), true, 'financial-service ready before the outage');
      // second contract with non-default terms (billing day 5, 30-day payment term), created directly in trading
      const draft = expectStatus(await post(`${ENERGY}/contracts`, {
        type: 'SALE', customerId: st.customerId, monthlyVolumeMwh: '120.000', priceBrlMwh: '205.50', flexibilityPct: '15.00',
        startDate: '2026-11-01', termMonths: 3, billingDay: 5, paymentTermDays: 30,
      }, { as: 'trader' }), 201, 'trader creates contract with custom terms');
      expectStatus(await post(`${ENERGY}/contracts/${draft.id}/submit`, undefined, { as: 'trader' }), 200, 'submit');
      st.custom = draft;
      return { contractId: st.contract.id, status: st.contract.status, customTermsContract: draft.code };
    });

    await sc.step('stop financial-service (kill host java process on :8081)', async () => {
      gatewayStats.expectUnavailable = true;
      st.pids = await stopFinancial();
      st.stoppedAt = Date.now();
      const r = await get(`${FIN}/invoices?size=1`, { as: 'financeiro', timeoutMs: 15_000 });
      assert(r.status === 0 || r.status >= 500, `financial should be unavailable via gateway, got HTTP ${r.status}`);
      return { killedPids: st.pids, gatewayAnswer: r.status };
    });

    await sc.step('while down: trader approves the contract -> ACTIVE (trading does not depend on financial)', async () => {
      const r = await post(`${ENERGY}/contracts/${st.contract.id}/approve`, undefined, { as: 'trader' });
      const c = expectStatus(r, 200, 'approve while financial is down');
      eq(c.status, 'ACTIVE', 'status');
      st.approvedAt = performance.now();
      st.approvedWall = Date.now();
      return { status: c.status, ms: Math.round(r.ms) };
    });

    await sc.step('while down: close measurement -> 201 (event goes through the trading outbox to Kafka)', async () => {
      const r = await post(`${ENERGY}/contracts/${st.contract.id}/measurements`, { competence: COMPETENCE, consumedMwh: '471.250' }, { as: 'trader' });
      st.measurement = expectStatus(r, 201, 'measurement while financial is down');
      eq(st.measurement.billableMwh, '440.000', 'billable clamped to 400 x 1.1');
      st.measuredWall = Date.now();
      const a2 = expectStatus(await post(`${ENERGY}/contracts/${st.custom.id}/approve`, undefined, { as: 'admin' }), 200, 'admin approves custom-terms contract');
      eq(a2.status, 'ACTIVE', 'custom contract status');
      st.customMeasurement = expectStatus(await post(`${ENERGY}/contracts/${st.custom.id}/measurements`, { competence: COMPETENCE, consumedMwh: '100.000' }, { as: 'trader' }), 201, 'custom contract measurement');
      eq(st.customMeasurement.billableMwh, '102.000', 'below band -> 120 x 0.85');
      return { billable: st.measurement.billableMwh, ms: Math.round(r.ms), customBillable: st.customMeasurement.billableMwh };
    });

    await sc.step('while down: other consumers still progress (commercial timeline gets CONTRACT_ACTIVATED)', async () => {
      const tl = await awaitTimeline(st.customerId, (e) => e.type === 'CONTRACT_ACTIVATED' && e.referenceId === st.contract.id, 'CONTRACT_ACTIVATED while financial down', st.approvedAt);
      sc.latency('energy.contract.activated -> commercial timeline', tl.ms);
      const audit = expectStatus(await get(`${ENERGY}/contracts/${st.contract.id}/audit`, { as: 'trader' }), 200, 'contract audit');
      assert(audit.some((a) => a.toStatus === 'ACTIVE'), 'audit has no transition to ACTIVE');
      return { propagationMs: Math.round(tl.ms) };
    });

    await sc.step('while down: intelligence assistant degrades instead of failing (soft)', async () => {
      const r = await post(`${INTEL}/ask`, { question: 'Quais faturas exigem atenção imediata?' }, { as: 'financeiro', timeoutMs: 30_000 });
      st.intelDown = { status: r.status, outcome: r.body?.outcome, degraded: r.body?.degraded, type: r.body?.type };
      assert(r.status === 200 || r.status === 503, `expected 200 (degraded) or 503 upstream-unavailable, got ${r.status}`);
      if (r.status === 200) assert(r.body.degraded === true || r.body.outcome === 'PARTIAL', `answered without flagging degradation: ${JSON.stringify(st.intelDown)}`);
      return st.intelDown;
    }, { soft: true });

    await sc.step(`keep financial-service down for ${config.outageHoldMs} ms in total; trading keeps serving reads`, async () => {
      const remaining = st.stoppedAt + config.outageHoldMs - Date.now();
      if (remaining > 0) await sleep(remaining);
      const c = expectStatus(await get(`${ENERGY}/contracts/${st.contract.id}/consumption`, { as: 'trader' }), 200, 'trading read during outage');
      eq(c.find((x) => x.competence === COMPETENCE)?.billableMwh, '440.000', 'measurement visible in trading');
      const fin = await get(`${FIN}/billing-schedule?contractId=${st.contract.id}`, { as: 'financeiro', timeoutMs: 15_000 });
      assert(fin.status === 0 || fin.status >= 500, `financial still unavailable, got ${fin.status}`);
      return { heldMs: Date.now() - st.stoppedAt };
    });

    await sc.step('restart financial-service and wait for readiness', async () => {
      st.downMs = Date.now() - st.stoppedAt;
      const t0 = performance.now();
      st.restartT0 = t0;
      st.started = startFinancial();
      st.readyMs = await waitFinancialReady();
      sc.note(`financial-service restarted as pid ${st.started.pid}, log ${st.started.logFile}`);
      return { downForMs: st.downMs, readyAfterMs: Math.round(st.readyMs), pid: st.started.pid };
    });

    await sc.step('after restart: billing schedule appears (contract.activated consumed from Kafka)', async () => {
      let firstTotal = null;
      const r = await poll('complete billing schedule after restart', async () => {
        const res = await get(`${FIN}/billing-schedule?contractId=${st.contract.id}&size=200`, { as: 'financeiro' });
        if (res.status !== 200 || res.body.total === 0) return null;
        firstTotal ??= res.body.total;
        return res.body.total === 6 ? res.body : null;
      }, { since: st.restartT0, timeoutMs: 120_000 });
      st.firstScheduleTotal = firstTotal;
      st.scheduleMs = r.ms;
      sc.latency('financial restart -> billing schedule visible', r.ms);
      return { rows: r.value.total, firstObservedRows: firstTotal, msFromRestart: Math.round(r.ms) };
    });

    await sc.step('after restart: invoice for the competence appears with the clamped amount', async () => {
      const r = await awaitInvoice(st.contract.id, COMPETENCE, st.customerId, st.restartT0, { timeoutMs: 120_000 });
      st.invoice = r.value;
      st.recoveryMs = r.ms;
      sc.latency('financial restart -> invoice visible', r.ms);
      eq(st.invoice.amount, D.mul(st.measurement.billableMwh, '230.00', 2), 'invoice amount');
      const det = expectStatus(await get(`${FIN}/invoices/${st.invoice.id}`, { as: 'financeiro' }), 200, 'invoice detail');
      eq(det.invoice.dueDate > det.invoice.issueDate, true, 'due date after issue date');
      const sched = expectStatus(await get(`${FIN}/billing-schedule?contractId=${st.contract.id}&size=50`, { as: 'financeiro' }), 200, 'schedule');
      eq(sched.items.find((x) => x.competence === COMPETENCE)?.status, 'INVOICED', 'schedule row status');
      eq(sched.items.filter((x) => x.competence === COMPETENCE).length, 1, 'single schedule row for competence');
      eq((await trialBalance()).balanced, true, 'ledger balanced');
      const timeToRecover = Date.now() - st.stoppedAt;
      sc.note(`Recovery: outage ${st.downMs} ms; restart->ready ${Math.round(st.readyMs)} ms; restart->schedule ${Math.round(st.scheduleMs)} ms; restart->invoice ${Math.round(st.recoveryMs)} ms; kill->invoice ${timeToRecover} ms`);
      sc.data.recovery = {
        outageMs: st.downMs,
        restartToReadyMs: Math.round(st.readyMs),
        restartToScheduleMs: Math.round(st.scheduleMs),
        restartToInvoiceMs: Math.round(st.recoveryMs),
        killToInvoiceMs: timeToRecover,
      };
      gatewayStats.expectUnavailable = false;
      return sc.data.recovery;
    });

    await sc.step('after recovery: invoices and schedule rows follow contract terms even if events were consumed out of order (soft)', async () => {
      const r = await awaitInvoice(st.custom.id, COMPETENCE, st.customerId, st.restartT0, { timeoutMs: 60_000 });
      const checks = [
        { c: st.contract, inv: st.invoice, termDays: 15, issue: '2026-12-10', due: '2026-12-25' },
        { c: st.custom, inv: r.value, termDays: 30, issue: '2026-12-05', due: '2027-01-04' },
      ];
      const report = [];
      const problems = [];
      for (const k of checks) {
        const det = expectStatus(await get(`${FIN}/invoices/${k.inv.id}`, { as: 'financeiro' }), 200, `invoice ${k.inv.number}`);
        const sched = expectStatus(await get(`${FIN}/billing-schedule?contractId=${k.c.id}&size=50`, { as: 'financeiro' }), 200, 'schedule');
        const row = sched.items.find((x) => x.competence === COMPETENCE);
        const days = Math.round((Date.parse(det.invoice.dueDate) - Date.parse(det.invoice.issueDate)) / 86_400_000);
        const item = det.items[0]?.description ?? '';
        const entry = { contract: k.c.code, invoice: det.invoice.number, issueDate: det.invoice.issueDate, dueDate: det.invoice.dueDate, termDays: days, item, scheduleRow: row && `${row.plannedIssueDate}/${row.plannedDueDate}/${row.expectedAmount}/${row.status}` };
        report.push(entry);
        if (days !== k.termDays) problems.push(`${k.c.code}: due date is issue + ${days} days, contract term is ${k.termDays}`);
        if (!item.includes('(SE)')) problems.push(`${k.c.code}: item "${item}" has no submarket`);
        if (row && (row.plannedIssueDate !== k.issue || row.plannedDueDate !== k.due)) problems.push(`${k.c.code}: schedule row ${COMPETENCE} planned ${row.plannedIssueDate}/${row.plannedDueDate}, calendar says ${k.issue}/${k.due}`);
      }
      if (st.firstScheduleTotal !== null && st.firstScheduleTotal < 6) problems.push(`${st.contract.code}: first schedule observed after restart had ${st.firstScheduleTotal} row(s) (invoice inserted before activation)`);
      if (problems.length) {
        sc.finding({
          title: 'financial-service bills with default terms when energy.consumption.measured is consumed before energy.contract.activated',
          detail: `After the outage financial consumed the two topics out of order (no cross-topic ordering). BillingService.onConsumptionMeasured logs "contract <id> unknown; issuing with default payment term" and uses DEFAULT_PAYMENT_TERM_DAYS=15 and submarket=null; the INVOICED schedule row is inserted from the invoice dates/amount, and onContractActivated later skips that competence (on conflict do nothing). Observed: ${problems.join('; ')}. Expected: retry/park the measurement until the contract terms are known (or carry the terms in the event).`,
        });
      }
      assert(!problems.length, problems.join('; '));
      return report;
    }, { soft: true });

    await sc.step('after recovery: invoice.issued still reaches commercial timeline', async () => {
      const tl = await awaitTimeline(st.customerId, (e) => e.type === 'INVOICE_ISSUED' && e.referenceId === st.invoice.id, 'INVOICE_ISSUED after recovery', performance.now());
      sc.latency('financial.invoice.issued -> commercial timeline', tl.ms);
      return { propagationMs: Math.round(tl.ms) };
    });
  } finally {
    gatewayStats.expectUnavailable = false;
    if (!financialPids().length) {
      const s = startFinancial();
      sc.note(`teardown restarted financial-service (pid ${s.pid})`);
      await waitFinancialReady();
    } else if (!(await financialReady())) {
      await waitFinancialReady();
    }
  }
}
