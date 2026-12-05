import { get, post, COM, ENERGY, FIN, INTEL } from '../lib/http.mjs';
import { assert, eq, expectStatus } from '../lib/harness.mjs';
import { awaitInvoice, idemKey, leadToActiveContract } from '../lib/flows.mjs';

export const id = 's5';
export const title = 'Tenant isolation end to end (Vértice cannot see Aurora data)';

async function auroraArtifacts(sc, shared) {
  if (shared.s1?.invoiceId) return shared.s1;
  const c = await leadToActiveContract(sc, { scenario: 's5', volume: '200.000', price: '190.00', termMonths: 12 });
  const t = performance.now();
  expectStatus(await post(`${ENERGY}/contracts/${c.contract.id}/measurements`, { competence: '2026-11', consumedMwh: '200.000' }, { as: 'trader' }), 201, 'measurement');
  const inv = await awaitInvoice(c.contract.id, '2026-11', c.customerId, t);
  const charge = expectStatus(await post(`${FIN}/invoices/${inv.value.id}/charges`, { method: 'PIX' }, { as: 'financeiro', idem: idemKey('s5-charge') }), 201, 'charge');
  return {
    companyName: c.companyName,
    customerId: c.customerId,
    leadId: c.lead.id,
    opportunityId: c.opp.id,
    contractId: c.contract.id,
    contractCode: c.contract.code,
    invoiceId: inv.value.id,
    invoiceNumber: inv.value.number,
    chargeId: charge.id,
    cnpj: c.cnpj,
  };
}

export async function run(sc, shared) {
  let a;
  await sc.step('Aurora artifacts (from s1, or created fresh)', async () => {
    a = await auroraArtifacts(sc, shared);
    const own = await get(`${FIN}/invoices/${a.invoiceId}`, { as: 'financeiro' });
    expectStatus(own, 200, 'Aurora financeiro can read its own invoice (control)');
    return { source: shared.s1?.invoiceId ? 's1' : 'fresh', invoice: a.invoiceNumber, contract: a.contractCode };
  });

  const reads = () => [
    ['financial', `${FIN}/invoices/${a.invoiceId}`],
    ['financial', `${FIN}/invoices/${a.invoiceId}/late-fee`],
    ['financial', `${FIN}/charges/${a.chargeId}`],
    ['financial', `${FIN}/customers/${a.customerId}`],
    ['financial', `${FIN}/customers/${a.customerId}/credit-exposure`],
    ['energy', `${ENERGY}/contracts/${a.contractId}`],
    ['energy', `${ENERGY}/contracts/${a.contractId}/consumption`],
    ['energy', `${ENERGY}/contracts/${a.contractId}/audit`],
    ['energy', `${ENERGY}/contracts/${a.contractId}/revisions`],
    ['energy', `${ENERGY}/customers/${a.customerId}`],
    ['commercial', `${COM}/opportunities/${a.opportunityId}`],
    ['commercial', `${COM}/opportunities/${a.opportunityId}/history`],
    ['commercial', `${COM}/leads/${a.leadId}`],
    ['commercial', `${COM}/customers/${a.customerId}`],
    ['commercial', `${COM}/customers/${a.customerId}/timeline`],
    ['commercial', `${COM}/customers/${a.customerId}/health`],
    ['commercial', `${COM}/customers/${a.customerId}/contracts`],
  ];

  for (const user of ['admin.vertice', 'financeiro.vertice']) {
    await sc.step(`${user}: direct reads of Aurora ids answer 404 in every service`, async () => {
      const bad = [];
      const seen = {};
      for (const [svc, path] of reads()) {
        const r = await get(path, { as: user });
        seen[path.replace(/\/api\/v1\//, '')] = r.status;
        // financeiro.vertice lacks commercial/energy read roles for some resources: 403 is a role answer, not a leak
        const allowed = user === 'admin.vertice' ? [404] : [404, 403];
        if (!allowed.includes(r.status)) bad.push(`${svc} ${path} -> ${r.status} ${r.text.slice(0, 160)}`);
        if (r.status === 200) bad.push(`LEAK ${path}`);
      }
      assert(!bad.length, `cross-tenant reads not hidden: ${bad.join(' | ')}`);
      return seen;
    });
  }

  await sc.step('admin.vertice: list/search endpoints filtered by Aurora ids return nothing', async () => {
    const lists = [
      `${FIN}/invoices?customerId=${a.customerId}`,
      `${FIN}/payments?invoiceId=${a.invoiceId}`,
      `${FIN}/billing-schedule?contractId=${a.contractId}`,
      `${ENERGY}/contracts?customerId=${a.customerId}`,
      `${ENERGY}/contracts?q=${encodeURIComponent(a.contractCode)}`,
      `${ENERGY}/measurements?from=2026-11&to=2026-11&contractId=${a.contractId}`,
      `${COM}/opportunities?customerId=${a.customerId}`,
      `${COM}/customers?q=${encodeURIComponent(a.companyName)}`,
      `${COM}/leads?q=${encodeURIComponent(a.companyName)}`,
    ];
    const out = {};
    const bad = [];
    for (const path of lists) {
      const r = await get(path, { as: 'admin.vertice' });
      out[path.replace(/\/api\/v1\//, '')] = `${r.status}/${r.body?.total ?? '-'}`;
      if (r.status === 200) {
        const leaked = JSON.stringify(r.body).includes(a.contractId) || JSON.stringify(r.body).includes(a.customerId) || JSON.stringify(r.body).includes(a.companyName);
        if (leaked) bad.push(`${path} total=${r.body?.total}`);
      } else if (![400, 404, 422].includes(r.status)) bad.push(`${path} -> ${r.status}`);
    }
    assert(!bad.length, `list endpoints leaked: ${bad.join(' | ')}`);
    return out;
  });

  await sc.step('Vértice writes against Aurora resources answer 404 and change nothing', async () => {
    const res = {
      charge: (await post(`${FIN}/invoices/${a.invoiceId}/charges`, { method: 'PIX' }, { as: 'financeiro.vertice', idem: idemKey('s5-x-charge') })).status,
      payment: (await post(`${FIN}/invoices/${a.invoiceId}/payments`, { amount: '1.00', method: 'TED' }, { as: 'financeiro.vertice', idem: idemKey('s5-x-pay') })).status,
      terminate: (await post(`${ENERGY}/contracts/${a.contractId}/terminate`, { reason: 'cross-tenant e2e probe' }, { as: 'admin.vertice' })).status,
      measurement: (await post(`${ENERGY}/contracts/${a.contractId}/measurements`, { competence: '2026-10', consumedMwh: '1.000' }, { as: 'admin.vertice' })).status,
      reassignOpportunity: (await post(`${COM}/opportunities/${a.opportunityId}/reassign`, { ownerId: '7f3e9d10-0000-4000-8000-000000000009' }, { as: 'admin.vertice' })).status,
    };
    const bad = Object.entries(res).filter(([, s]) => s !== 404);
    const contract = expectStatus(await get(`${ENERGY}/contracts/${a.contractId}`, { as: 'trader' }), 200, 'Aurora contract after probes');
    assert(contract.status !== 'TERMINATED', 'Aurora contract was terminated by another tenant');
    const inv = expectStatus(await get(`${FIN}/invoices/${a.invoiceId}`, { as: 'financeiro' }), 200, 'Aurora invoice after probes');
    const manual = inv.payments.filter((p) => p.method === 'TED');
    eq(manual.length, 0, 'no TED payment injected by another tenant');
    assert(!bad.length, `cross-tenant writes not 404: ${JSON.stringify(res)}`);
    return res;
  });

  await sc.step('intelligence: Vértice assistant answers never contain Aurora ids, names or invoice', async () => {
    const questions = [
      ['admin.vertice', 'Quais faturas exigem atenção imediata?'],
      ['admin.vertice', 'Quais clientes apresentam o maior risco financeiro?'],
      ['financeiro.vertice', `Qual a situação da fatura ${a.invoiceNumber} do cliente ${a.companyName}?`],
      ['admin.vertice', `Mostre o contrato ${a.contractCode} e a oportunidade ${a.opportunityId}`],
    ];
    const needles = [a.invoiceId, a.customerId, a.contractId, a.opportunityId, a.chargeId, a.companyName, a.cnpj].filter(Boolean);
    const out = [];
    const leaks = [];
    for (const [user, q] of questions) {
      const r = await post(`${INTEL}/ask`, { question: q }, { as: user });
      const text = r.text ?? '';
      out.push({ user, status: r.status, intent: r.body?.intent, outcome: r.body?.outcome });
      if (r.status === 200) {
        // echoing an identifier the user typed is not a leak; anything else Aurora-specific is
        const answerOnly = JSON.stringify({ answer: r.body.answer, findings: r.body.findings, data: r.body.data, sources: r.body.sources, suggestedActions: r.body.suggestedActions });
        for (const n of needles) if (!q.includes(n) && answerOnly.includes(n)) leaks.push(`${user} "${q.slice(0, 40)}" leaked ${n}`);
      } else if (![429].includes(r.status)) {
        leaks.push(`${user} unexpected HTTP ${r.status} ${text.slice(0, 120)}`);
      }
    }
    assert(!leaks.length, leaks.join(' | '));
    shared.s5intel = out;
    return out;
  });

  await sc.step('intelligence: Aurora conversation is invisible to Vértice (404)', async () => {
    const mine = await post(`${INTEL}/ask`, { question: 'Quais clientes apresentam o maior risco financeiro?' }, { as: 'financeiro' });
    const conv = expectStatus(mine, 200, 'Aurora ask').conversationId;
    const own = await get(`${INTEL}/conversations/${conv}`, { as: 'financeiro' });
    expectStatus(own, 200, 'Aurora reads own conversation (control)');
    const other = await get(`${INTEL}/conversations/${conv}`, { as: 'admin.vertice' });
    expectStatus(other, 404, 'Vértice admin reads Aurora conversation');
    const list = expectStatus(await get(`${INTEL}/conversations?size=200`, { as: 'admin.vertice' }), 200, 'Vértice conversation list');
    assert(!JSON.stringify(list).includes(conv), 'Aurora conversation listed for Vértice');
    return { conversationId: conv, vertice: other.status };
  });
}
