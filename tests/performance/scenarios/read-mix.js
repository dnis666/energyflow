import http from 'k6/http';
import { check } from 'k6';
import { token, headers } from '../lib/auth.js';
import { base, pick, int, perEndpointThresholds } from '../lib/config.js';

const RATE = Number(__ENV.RATE || 300);
const DURATION = __ENV.DURATION || '3m';
const STAGES = __ENV.PROFILE === 'stress'
  ? [
      { target: 200, duration: '30s' },
      { target: 600, duration: '1m' },
      { target: 1000, duration: '1m' },
      { target: 1500, duration: '1m' },
      { target: 2000, duration: '1m' },
    ]
  : null;

const statuses = ['OPEN', 'OVERDUE', 'PAID', 'PARTIALLY_PAID'];
const page = () => (Math.random() < 0.9 ? int(0, 25) : int(26, 400));

const ALL_ENDPOINTS = [
  { name: 'fin_dashboard', svc: 'financial', user: 'executivo', weight: 8, path: () => '/api/v1/financial/dashboard' },
  { name: 'fin_invoices', svc: 'financial', user: 'financeiro', weight: 15,
    path: () => `/api/v1/financial/invoices?page=${page()}&size=20&sort=issueDate,desc${Math.random() < 0.5 ? `&status=${statuses[int(0, 3)]}` : ''}` },
  { name: 'fin_aging', svc: 'financial', user: 'financeiro', weight: 5, path: () => '/api/v1/financial/receivables/aging' },
  { name: 'fin_cash_flow', svc: 'financial', user: 'financeiro', weight: 5, path: () => '/api/v1/financial/cash-flow' },
  { name: 'fin_payments', svc: 'financial', user: 'financeiro', weight: 5, path: () => `/api/v1/financial/payments?page=${page()}&size=20` },
  { name: 'fin_top_risk', svc: 'financial', user: 'financeiro', weight: 4, path: () => '/api/v1/financial/credit-exposure/top-risk' },
  { name: 'fin_trial_balance', svc: 'financial', user: 'financeiro', weight: 3, path: () => '/api/v1/financial/ledger/trial-balance' },
  { name: 'energy_dashboard', svc: 'energy', user: 'executivo', weight: 8, path: () => '/api/v1/energy/dashboard' },
  { name: 'energy_contracts', svc: 'energy', user: 'trader', weight: 12, path: () => `/api/v1/energy/contracts?page=${int(0, 30)}&size=20` },
  { name: 'energy_portfolio', svc: 'energy', user: 'trader', weight: 5, path: () => '/api/v1/energy/analytics/portfolio' },
  { name: 'energy_exposure', svc: 'energy', user: 'trader', weight: 4, path: () => '/api/v1/energy/analytics/exposure' },
  { name: 'energy_measurements', svc: 'energy', user: 'trader', weight: 6, path: () => `/api/v1/energy/measurements?page=${page()}&size=20` },
  { name: 'com_pipeline', svc: 'commercial', user: 'gerente.vendas', weight: 6, path: () => '/api/v1/commercial/pipeline/board' },
  { name: 'com_customers', svc: 'commercial', user: 'gerente.vendas', weight: 6, path: () => `/api/v1/commercial/customers?page=${int(0, 20)}&size=20` },
  { name: 'com_leads', svc: 'commercial', user: 'gerente.vendas', weight: 5, path: () => `/api/v1/commercial/leads?page=${int(0, 50)}&size=20` },
  { name: 'com_growth', svc: 'commercial', user: 'executivo', weight: 3, path: () => '/api/v1/commercial/growth/metrics' },
  { name: 'com_health', svc: 'commercial', user: 'cs', weight: 3, path: () => '/api/v1/commercial/cx/health-scores' },
];

const ONLY = (__ENV.ONLY || '').split(',').filter(Boolean);
const ENDPOINTS = ONLY.length ? ALL_ENDPOINTS.filter((e) => ONLY.includes(e.svc)) : ALL_ENDPOINTS;

export const options = {
  discardResponseBodies: true,
  scenarios: {
    reads: STAGES
      ? { executor: 'ramping-arrival-rate', startRate: 50, timeUnit: '1s', preAllocatedVUs: 200, maxVUs: 1500, stages: STAGES }
      : { executor: 'constant-arrival-rate', rate: RATE, timeUnit: '1s', duration: DURATION, preAllocatedVUs: 100, maxVUs: 800 },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<300', 'p(99)<800'],
    ...perEndpointThresholds(ENDPOINTS.map((e) => e.name), 500),
  },
};

export function setup() {
  const users = [...new Set(ENDPOINTS.map((e) => e.user))];
  return Object.fromEntries(users.map((u) => [u, token(u)]));
}

export default function (tokens) {
  const e = pick(ENDPOINTS);
  const res = http.get(`${base(e.svc)}${e.path()}`, { ...headers(tokens[e.user]), tags: { name: e.name } });
  check(res, { 'status 200': (r) => r.status === 200 });
}
