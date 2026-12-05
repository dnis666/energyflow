import http from 'k6/http';
import { check } from 'k6';
import { token, headers } from '../lib/auth.js';
import { base, pick, int, perEndpointThresholds } from '../lib/config.js';

const RATE = Number(__ENV.RATE || 30);
const DURATION = __ENV.DURATION || '2m';
const recentKeys = [];

const segments = ['INDUSTRIA', 'AGRO', 'VAREJO', 'SAUDE', 'SERVICOS'];
const submarkets = ['SE', 'S', 'NE', 'N'];

const ACTIONS = [
  { name: 'fin_manual_payment', weight: 45, run: payment },
  { name: 'fin_payment_replay', weight: 10, run: replay },
  { name: 'com_create_lead', weight: 35, run: lead },
  { name: 'com_create_activity', weight: 10, run: activity },
];

export const options = {
  scenarios: {
    writes: { executor: 'constant-arrival-rate', rate: RATE, timeUnit: '1s', duration: DURATION, preAllocatedVUs: 50, maxVUs: 300 },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<500'],
    ...perEndpointThresholds(ACTIONS.map((a) => a.name), 800),
  },
};

export function setup() {
  const fin = token('financeiro');
  const com = token('gerente.vendas');
  const invoices = [];
  for (const status of ['OPEN', 'OVERDUE']) {
    for (let p = 0; p < 10 && invoices.length < 1500; p++) {
      const res = http.get(`${base('financial')}/api/v1/financial/invoices?status=${status}&page=${p}&size=200`, headers(fin));
      if (res.status !== 200) throw new Error(`${status} invoices: ${res.status}`);
      for (const i of res.json('items')) invoices.push(i.id);
      if (res.json('items').length < 200) break;
    }
  }
  if (!invoices.length) throw new Error('no OPEN or OVERDUE invoices to pay');
  const leadsRes = http.get(`${base('commercial')}/api/v1/commercial/leads?page=0&size=100`, headers(com));
  if (leadsRes.status !== 200) throw new Error(`leads: ${leadsRes.status}`);
  const leads = leadsRes.json('items').map((l) => l.id);
  return { fin, com, invoices, leads };
}

function payment(d) {
  const key = `k6-pay-${__VU}-${__ITER}-${Date.now()}-${int(0, 1e6)}`;
  const invoice = d.invoices[int(0, d.invoices.length - 1)];
  const body = JSON.stringify({ amount: '1.00', method: 'PIX', reference: key.slice(0, 64) });
  const res = http.post(`${base('financial')}/api/v1/financial/invoices/${invoice}/payments`, body,
    { ...headers(d.fin, { 'Content-Type': 'application/json', 'Idempotency-Key': key }), tags: { name: 'fin_manual_payment' } });
  if (res.status === 201 || res.status === 200) {
    recentKeys.push({ key, invoice, body });
    if (recentKeys.length > 50) recentKeys.shift();
  }
  return res;
}

function replay(d) {
  if (!recentKeys.length) return payment(d);
  const r = recentKeys[int(0, recentKeys.length - 1)];
  return http.post(`${base('financial')}/api/v1/financial/invoices/${r.invoice}/payments`, r.body,
    { ...headers(d.fin, { 'Content-Type': 'application/json', 'Idempotency-Key': r.key }), tags: { name: 'fin_payment_replay' } });
}

function lead(d) {
  const body = JSON.stringify({
    companyName: `Carga Sintética ${__VU}-${__ITER}`,
    source: 'INBOUND',
    segment: segments[int(0, segments.length - 1)],
    submarket: submarkets[int(0, submarkets.length - 1)],
    state: 'SP',
    estimatedMonthlyMwh: String(int(100, 5000)),
  });
  return http.post(`${base('commercial')}/api/v1/commercial/leads`, body,
    { ...headers(d.com, { 'Content-Type': 'application/json' }), tags: { name: 'com_create_lead' } });
}

function activity(d) {
  const body = JSON.stringify({ type: 'NOTE', subject: `Nota de carga ${__VU}-${__ITER}`, leadId: d.leads[int(0, d.leads.length - 1)] });
  return http.post(`${base('commercial')}/api/v1/commercial/activities`, body,
    { ...headers(d.com, { 'Content-Type': 'application/json' }), tags: { name: 'com_create_activity' } });
}

export default function (d) {
  const a = pick(ACTIONS);
  const res = a.run(d);
  check(res, { 'write accepted': (r) => r.status >= 200 && r.status < 300 });
}
