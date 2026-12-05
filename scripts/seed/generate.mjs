#!/usr/bin/env node
// Deterministic synthetic dataset generator for EnergyFlow.
// Usage: node scripts/seed/generate.mjs [full|dev|test] [outDir]
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const PROFILES = {
  full: { orgs: 10, customers: 500, saleContracts: 700, purchaseContracts: 300, invoices: 10000, leads: 2000, opportunities: 500, suppliers: 40 },
  dev: { orgs: 3, customers: 60, saleContracts: 90, purchaseContracts: 30, invoices: 1000, leads: 240, opportunities: 60, suppliers: 10 },
  test: { orgs: 2, customers: 12, saleContracts: 16, purchaseContracts: 6, invoices: 150, leads: 30, opportunities: 12, suppliers: 4 },
};

const profileName = process.argv[2] ?? 'dev';
const P = PROFILES[profileName];
if (!P) throw new Error(`unknown profile ${profileName}`);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = process.argv[3] ?? join(root, 'data', 'seed', profileName);

// Reference "today" is fixed so the dataset is reproducible regardless of run date.
const TODAY = '2026-12-04';
const COMPETENCES = monthsBack('2026-11', 24);

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(20261204);
const rint = (min, max) => min + Math.floor(rnd() * (max - min + 1));
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
const chance = (p) => rnd() < p;
function weighted(entries) {
  const total = entries.reduce((s, [, w]) => s + w, 0);
  let r = rnd() * total;
  for (const [v, w] of entries) { if ((r -= w) < 0) return v; }
  return entries[entries.length - 1][0];
}
function uuid() {
  const h = [...Array(32)].map(() => Math.floor(rnd() * 16).toString(16));
  h[12] = '4'; h[16] = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  const s = h.join('');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}
function monthsBack(last, n) {
  const [y, m] = last.split('-').map(Number);
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}
const addMonths = (comp, k) => monthsBack(comp, 1).map(() => { const [y, m] = comp.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + k, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; })[0];
const day = (comp, d) => `${comp}-${String(d).padStart(2, '0')}`;
const addDays = (date, n) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const ts = (date, h = 12, mi = 0) => `${date}T${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}:00Z`;
const lastDay = (comp) => { const [y, m] = comp.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };

// Fixed-point helpers. Energy in kWh (BigInt) -> MWh string with 3 decimals; money in cents (BigInt) -> "123.45".
const mwh = (kwh) => { const s = kwh.toString().padStart(4, '0'); return `${s.slice(0, -3)}.${s.slice(-3)}`; };
const brl = (cents) => { const neg = cents < 0n; const a = neg ? -cents : cents; const s = a.toString().padStart(3, '0'); return `${neg ? '-' : ''}${s.slice(0, -2)}.${s.slice(-2)}`; };
// Half-even division for BigInt.
function divHalfEven(n, d) {
  const q = n / d, r = n % d;
  const twice = 2n * (r < 0n ? -r : r);
  if (twice > d || (twice === d && q % 2n !== 0n)) return q + (n < 0n ? -1n : 1n);
  return q;
}
// amount cents = kWh * price(cents per MWh) / 1000
const amountOf = (kwh, priceCentsMwh) => divHalfEven(kwh * priceCentsMwh, 1000n);

function cnpj() {
  const n = [...Array(8)].map(() => rint(0, 9)).concat([0, 0, 0, 1]);
  const dv = (base) => { const w = base.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]; const s = base.reduce((a, d, i) => a + d * w[i], 0) % 11; return s < 2 ? 0 : 11 - s; };
  n.push(dv(n)); n.push(dv(n));
  const s = n.join('');
  return `${s.slice(0, 2)}.${s.slice(2, 5)}.${s.slice(5, 8)}/${s.slice(8, 12)}-${s.slice(12)}`;
}

const ORG_NAMES = ['Aurora Comercializadora de Energia', 'Vértice Energia Livre', 'Horizonte Trading de Energia', 'Cerrado Power Comercializadora', 'Atlântica Energia Comercial', 'Planalto Energia Livre', 'Ipê Comercializadora', 'Serra Azul Energia', 'Pampa Trading de Energia', 'Litoral Energia Comercial'];
const ORG_WEIGHTS = [30, 18, 12, 9, 8, 7, 5, 4, 4, 3];
const FIRST = ['Ana', 'Bruno', 'Carla', 'Diego', 'Eduarda', 'Felipe', 'Gabriela', 'Henrique', 'Isabela', 'João', 'Larissa', 'Marcelo', 'Natália', 'Otávio', 'Paula', 'Rafael', 'Sofia', 'Thiago', 'Vanessa', 'Leonardo', 'Mariana', 'Pedro', 'Juliana', 'Ricardo'];
const LAST = ['Silva', 'Souza', 'Oliveira', 'Santos', 'Pereira', 'Lima', 'Carvalho', 'Ferreira', 'Rodrigues', 'Almeida', 'Costa', 'Gomes', 'Martins', 'Araújo', 'Barbosa', 'Ribeiro', 'Rocha', 'Moura'];
const PREFIX = ['Metalúrgica', 'Indústria', 'Frigorífico', 'Têxtil', 'Supermercados', 'Hospital', 'Laticínios', 'Cerâmica', 'Plásticos', 'Logística', 'Shopping', 'Química', 'Papel e Celulose', 'Agroindustrial', 'Vidros', 'Data Center', 'Bebidas', 'Fundição', 'Moinho', 'Embalagens'];
const SUFFIX = ['Paraná', 'Vale Verde', 'São Bento', 'Bandeirantes', 'Rio Claro', 'Nova Esperança', 'Itaipu', 'Santa Clara', 'Boa Vista', 'Três Rios', 'Monte Alto', 'Serrana', 'Guarani', 'Tropical', 'Continental', 'Atlas', 'Cruzeiro', 'Mantiqueira', 'Jacarandá', 'Pioneira'];
const SEGMENTS = { 'Metalúrgica': 'INDUSTRIA', 'Indústria': 'INDUSTRIA', 'Frigorífico': 'AGRO', 'Têxtil': 'INDUSTRIA', 'Supermercados': 'VAREJO', 'Hospital': 'SAUDE', 'Laticínios': 'AGRO', 'Cerâmica': 'INDUSTRIA', 'Plásticos': 'INDUSTRIA', 'Logística': 'SERVICOS', 'Shopping': 'VAREJO', 'Química': 'INDUSTRIA', 'Papel e Celulose': 'INDUSTRIA', 'Agroindustrial': 'AGRO', 'Vidros': 'INDUSTRIA', 'Data Center': 'SERVICOS', 'Bebidas': 'INDUSTRIA', 'Fundição': 'INDUSTRIA', 'Moinho': 'AGRO', 'Embalagens': 'INDUSTRIA' };
const STATES = { SE: ['SP', 'MG', 'RJ', 'ES', 'GO', 'MT', 'MS', 'DF'], S: ['PR', 'SC', 'RS'], NE: ['BA', 'PE', 'CE', 'RN', 'PB', 'AL', 'SE', 'MA', 'PI'], N: ['PA', 'AM', 'TO', 'RO'] };
const DISTRIBUTORS = { SE: ['CPFL Paulista', 'Enel SP', 'Cemig D', 'Light', 'EDP ES', 'Equatorial GO'], S: ['Copel DIS', 'Celesc', 'RGE Sul', 'CEEE Equatorial'], NE: ['Coelba', 'Neoenergia PE', 'Enel CE', 'Cosern'], N: ['Equatorial PA', 'Amazonas Energia', 'Energisa TO'] };
const SOURCES = ['HIDRAULICA', 'EOLICA', 'SOLAR', 'BIOMASSA', 'PCH'];

// Fixed IDs for the two demo organizations and their Keycloak users (see infrastructure/keycloak/energyflow-realm.json).
const FIXED_ORG_IDS = ['0b7c1c2e-5f6a-4b8e-9a51-6f2d0c1a0001', '0b7c1c2e-5f6a-4b8e-9a51-6f2d0c1a0002'];
export const DEMO_USERS = [
  { id: '7f3e9d10-0000-4000-8000-000000000001', username: 'admin', name: 'Helena Prado', role: 'ADMIN', org: 0 },
  { id: '7f3e9d10-0000-4000-8000-000000000002', username: 'executivo', name: 'Roberto Caldeira', role: 'EXECUTIVE', org: 0 },
  { id: '7f3e9d10-0000-4000-8000-000000000003', username: 'financeiro', name: 'Camila Duarte', role: 'FINANCIAL_ANALYST', org: 0 },
  { id: '7f3e9d10-0000-4000-8000-000000000004', username: 'trader', name: 'Gustavo Nery', role: 'ENERGY_TRADER', org: 0 },
  { id: '7f3e9d10-0000-4000-8000-000000000005', username: 'gerente.vendas', name: 'Patrícia Lemos', role: 'SALES_MANAGER', org: 0 },
  { id: '7f3e9d10-0000-4000-8000-000000000006', username: 'vendedor', name: 'Lucas Tavares', role: 'SALES_REPRESENTATIVE', org: 0 },
  { id: '7f3e9d10-0000-4000-8000-000000000007', username: 'cs', name: 'Fernanda Rios', role: 'CUSTOMER_SUCCESS', org: 0 },
  { id: '7f3e9d10-0000-4000-8000-000000000008', username: 'auditor', name: 'Marcos Vidal', role: 'AUDITOR', org: 0 },
  { id: '7f3e9d10-0000-4000-8000-000000000009', username: 'admin.vertice', name: 'Sérgio Bastos', role: 'ADMIN', org: 1 },
  { id: '7f3e9d10-0000-4000-8000-00000000000a', username: 'financeiro.vertice', name: 'Aline Moraes', role: 'FINANCIAL_ANALYST', org: 1 },
];

// ---------- Organizations, users, reps ----------
const organizations = ORG_NAMES.slice(0, P.orgs).map((name, i) => ({
  id: FIXED_ORG_IDS[i] ?? uuid(), name, slug: name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/-$/, ''), cnpj: cnpj(), createdAt: ts('2022-01-10'),
}));
const orgWeights = organizations.map((o, i) => [o, ORG_WEIGHTS[i]]);

const salesReps = [];
for (const [i, org] of organizations.entries()) {
  for (const u of DEMO_USERS.filter((u) => u.org === i && ['SALES_REPRESENTATIVE', 'SALES_MANAGER'].includes(u.role))) {
    salesReps.push({ id: u.id, orgId: org.id, name: u.name, email: `${u.username}@${org.slug}.example`, role: u.role, active: true });
  }
  const n = Math.max(2, Math.round(ORG_WEIGHTS[i] / 4));
  for (let k = 0; k < n; k++) {
    const name = `${pick(FIRST)} ${pick(LAST)}`;
    salesReps.push({ id: uuid(), orgId: org.id, name, email: `${name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(' ', '.')}${k}@${org.slug}.example`, role: 'SALES_REPRESENTATIVE', active: chance(0.92) });
  }
}
const repsOf = (orgId) => salesReps.filter((r) => r.orgId === orgId);

// ---------- Suppliers ----------
const suppliers = [];
for (let i = 0; i < P.suppliers; i++) {
  const source = pick(SOURCES);
  suppliers.push({ id: uuid(), orgId: organizations[i % organizations.length].id, name: `${pick(['Geradora', 'Usina', 'Parque', 'Complexo', 'Central'])} ${pick(SUFFIX)} ${source === 'EOLICA' ? 'Eólica' : source === 'SOLAR' ? 'Solar' : source === 'BIOMASSA' ? 'Bioenergia' : 'Hidrelétrica'} ${i + 1}`, cnpj: cnpj(), energySource: source, submarket: pick(['SE', 'SE', 'S', 'NE', 'NE', 'N']) });
}

// ---------- PLD simulated prices ----------
const pldPrices = [];
const allComps = monthsBack('2027-12', 37);
for (const sub of ['SE', 'S', 'NE', 'N']) {
  for (const comp of allComps) {
    const m = Number(comp.slice(5));
    const dry = m >= 5 && m <= 11 ? 1 : 0;
    const base = { SE: 140, S: 132, NE: 95, N: 110 }[sub];
    const val = Math.max(58.6, Math.min(751.73, base + dry * rint(40, 190) + rint(-25, 35) + (comp.startsWith('2025-0') ? 20 : 0)));
    pldPrices.push({ submarket: sub, competence: comp, priceBrlMwh: val.toFixed(2), simulated: true });
  }
}

// ---------- Customers, contacts, consumer units ----------
const customers = [], contacts = [], consumerUnits = [];
for (let i = 0; i < P.customers; i++) {
  const org = weighted(orgWeights);
  const prefix = pick(PREFIX);
  const submarket = weighted([['SE', 55], ['S', 20], ['NE', 18], ['N', 7]]);
  const profile = weighted([['GOOD', 70], ['LATE', 18], ['DEFAULTER', 7], ['CHURNED', 5]]);
  const createdAt = addDays('2023-01-05', rint(0, 900));
  const c = {
    id: uuid(), orgId: org.id, legalName: `${prefix} ${pick(SUFFIX)} ${pick(['Ltda', 'S.A.', 'Eireli', 'Ltda'])}`, tradeName: `${prefix} ${pick(SUFFIX)}`.trim(), cnpj: cnpj(), segment: SEGMENTS[prefix], size: weighted([['MEDIO', 50], ['GRANDE', 35], ['CORPORATIVO', 15]]),
    state: pick(STATES[submarket]), submarket, status: profile === 'CHURNED' ? 'CHURNED' : 'ACTIVE', paymentProfile: profile,
    creditLimitBrl: brl(BigInt(rint(5, 120)) * 1000000n), riskRating: { GOOD: pick(['A', 'A', 'B']), LATE: pick(['B', 'C']), DEFAULTER: pick(['C', 'D']), CHURNED: pick(['B', 'C']) }[profile],
    accountManagerId: pick(repsOf(org.id)).id, createdAt: ts(createdAt), churnedAt: null,
  };
  customers.push(c);
  for (let k = 0; k < rint(1, 3); k++) {
    const name = `${pick(FIRST)} ${pick(LAST)}`;
    contacts.push({ id: uuid(), orgId: org.id, customerId: c.id, name, role: k === 0 ? pick(['Diretor Financeiro', 'Gerente de Utilidades', 'Gerente de Suprimentos']) : pick(['Analista de Energia', 'Coordenador Industrial', 'Controller']), email: `${name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(' ', '.')}@cliente${i}.example`, phone: `+55 ${rint(11, 99)} 9${rint(1000, 9999)}-${rint(1000, 9999)}`, primary: k === 0 });
  }
  for (let k = 0; k < rint(1, 3); k++) {
    consumerUnits.push({ id: uuid(), orgId: org.id, customerId: c.id, code: `UC-${String(i + 1).padStart(4, '0')}-${k + 1}`, distributor: pick(DISTRIBUTORS[submarket]), submarket, voltageClass: pick(['A4', 'A4', 'A3a', 'A3', 'A2']), contractedDemandKw: rint(500, 12000) });
  }
}

// ---------- Contracts ----------
const contracts = [];
let contractSeq = 0;
const nowComp = '2026-12';
function makeContract({ type, org, customer, supplier, start, months, renewalOf }) {
  contractSeq++;
  const end = addMonths(start, months - 1);
  const volKwh = BigInt(Math.round(Math.exp(Math.log(150) + rnd() * (Math.log(4000) - Math.log(150)))) * 1000);
  const priceCents = BigInt(type === 'SALE' ? rint(16000, 26000) : rint(13000, 21000)) * 100n / 100n * 100n / 100n;
  let status;
  if (start > nowComp) status = chance(0.5) ? 'PENDING_APPROVAL' : 'DRAFT';
  else if (end < '2026-11') status = 'EXPIRED';
  else status = 'ACTIVE';
  if (status === 'ACTIVE' && customer?.status === 'CHURNED') status = 'TERMINATED';
  const c = {
    id: uuid(), orgId: org.id, code: `${type === 'SALE' ? 'CV' : 'CC'}-${start.slice(0, 4)}-${String(contractSeq).padStart(5, '0')}`, type,
    customerId: customer?.id ?? null, supplierId: supplier?.id ?? null, counterpartyName: customer?.legalName ?? supplier.name,
    submarket: customer?.submarket ?? supplier.submarket, energySource: supplier?.energySource ?? pick(['CONVENCIONAL', 'INCENTIVADA_50', 'INCENTIVADA_100', 'CONVENCIONAL']),
    startDate: `${start}-01`, endDate: lastDay(end), termMonths: months, monthlyVolumeMwh: mwh(volKwh), priceBrlMwh: brl(priceCents),
    flexibilityPct: pick(['5.00', '10.00', '10.00', '15.00']), priceIndex: 'IPCA', adjustmentMonth: Number(start.slice(5)), billingDay: pick([5, 10, 15]), paymentTermDays: pick([10, 15, 20]),
    status, renewalOfId: renewalOf ?? null, approvedAt: status === 'DRAFT' || status === 'PENDING_APPROVAL' ? null : ts(addDays(`${start}-01`, -rint(10, 40))),
    terminatedAt: status === 'TERMINATED' ? ts('2026-08-31') : null,
    _volKwh: volKwh, _priceCents: priceCents,
  };
  contracts.push(c);
  return c;
}
for (let i = 0; i < P.saleContracts; i++) {
  const customer = customers[i % customers.length];
  const org = organizations.find((o) => o.id === customer.orgId);
  const prior = contracts.filter((c) => c.customerId === customer.id);
  if (prior.length && prior[prior.length - 1].endDate < '2026-10' && chance(0.6)) {
    const last = prior[prior.length - 1];
    const start = addMonths(last.endDate.slice(0, 7), 1);
    makeContract({ type: 'SALE', org, customer, start, months: pick([12, 24, 36]), renewalOf: last.id });
  } else {
    makeContract({ type: 'SALE', org, customer, start: pick(monthsBack('2026-06', 36)), months: pick([12, 24, 24, 36, 36, 48, 60]) });
  }
}
for (const c of customers.filter((c) => c.status === 'CHURNED')) c.churnedAt = ts('2026-08-31');
for (let i = 0; i < P.purchaseContracts; i++) {
  const supplier = suppliers[i % suppliers.length];
  const org = organizations.find((o) => o.id === supplier.orgId);
  makeContract({ type: 'PURCHASE', org, supplier, start: pick(monthsBack('2024-12', 24)), months: pick([48, 60, 60, 120]) });
}
// Hedge the portfolio: each organization buys 94–103% of what it sells per submarket (average
// active sale volume over the window). Purchase contracts are reallocated across submarkets by need.
for (const org of organizations) {
  const need = new Map();
  for (const c of contracts.filter((c) => c.orgId === org.id && c.type === 'SALE')) {
    const months = COMPETENCES.filter((m) => c.startDate.slice(0, 7) <= m && c.endDate.slice(0, 7) >= m).length;
    need.set(c.submarket, (need.get(c.submarket) ?? 0n) + (c._volKwh * BigInt(months)) / BigInt(COMPETENCES.length));
  }
  const purchases = contracts.filter((c) => c.orgId === org.id && c.type === 'PURCHASE');
  const subs = [...need.entries()].filter(([, v]) => v > 0n).sort((a, b) => (b[1] > a[1] ? 1 : -1));
  if (!purchases.length || !subs.length) continue;
  const total = subs.reduce((s, [, v]) => s + v, 0n);
  const alloc = subs.map(([sub, v]) => [sub, Math.max(1, Math.round((Number(v) / Number(total)) * purchases.length))]);
  let k = 0;
  for (const [sub, n] of alloc) {
    const group = purchases.slice(k, k + n);
    k += n;
    if (!group.length) continue;
    const hedgeBp = 9400n + BigInt((org.slug.length * 37) % 900);
    const perContract = (need.get(sub) * hedgeBp) / 10000n / BigInt(group.length);
    for (const c of group) {
      c.submarket = sub;
      c._volKwh = perContract;
      c.monthlyVolumeMwh = mwh(perContract);
    }
  }
}
// A few future contracts awaiting approval (exercise the approval -> billing workflow).
for (let i = 0; i < Math.max(2, Math.round(P.saleContracts * 0.02)); i++) {
  const customer = customers[(i * 7) % customers.length];
  if (customer.status === 'CHURNED') continue;
  makeContract({ type: 'SALE', org: organizations.find((o) => o.id === customer.orgId), customer, start: '2027-01', months: 24 });
}
const activeIn = (c, comp) => c.startDate.slice(0, 7) <= comp && c.endDate.slice(0, 7) >= comp && !['DRAFT', 'PENDING_APPROVAL'].includes(c.status) && !(c.status === 'TERMINATED' && comp > '2026-08');

// ---------- Consumption ----------
const consumption = [];
const customerDeviation = new Map(customers.map((c) => [c.id, chance(0.12) ? 1 + rint(15, 40) / 100 : chance(0.08) ? 1 - rint(15, 35) / 100 : 1]));
for (const c of contracts.filter((c) => c.type === 'SALE')) {
  const unit = consumerUnits.find((u) => u.customerId === c.customerId);
  for (const comp of COMPETENCES) {
    if (!activeIn(c, comp)) continue;
    const m = Number(comp.slice(5));
    const season = 1 + 0.06 * Math.sin(((m - 1) / 12) * 2 * Math.PI);
    let factor = season * customerDeviation.get(c.customerId) * (0.92 + rnd() * 0.14);
    let anomaly = false;
    if (chance(0.012)) { factor *= pick([0.35, 1.8, 2.1]); anomaly = true; }
    const kwh = BigInt(Math.round(Number(c._volKwh) * factor));
    consumption.push({ id: uuid(), orgId: c.orgId, contractId: c.id, customerId: c.customerId, consumerUnitId: unit.id, competence: comp, consumedMwh: mwh(kwh), source: 'SCDE_SIMULADO', syntheticAnomaly: anomaly, _kwh: kwh });
  }
}
const consumptionKey = new Map(consumption.map((r) => [`${r.contractId}|${r.competence}`, r]));

// ---------- Invoices & payments (sale side) ----------
const candidates = [];
for (const comp of COMPETENCES) for (const c of contracts.filter((c) => c.type === 'SALE')) if (activeIn(c, comp) && consumptionKey.has(`${c.id}|${comp}`)) candidates.push([comp, c]);
const invoices = [], invoiceItems = [], payments = [], paymentAttempts = [], billingSchedule = [];
let invSeq = 0;
const customerById = new Map(customers.map((c) => [c.id, c]));
candidates.reverse();
for (const [comp, c] of candidates) {
  const cons = consumptionKey.get(`${c.id}|${comp}`);
  const flex = BigInt(Math.round(Number(c.flexibilityPct) * 100));
  const minK = c._volKwh * (10000n - flex) / 10000n, maxK = c._volKwh * (10000n + flex) / 10000n;
  const billedK = cons._kwh < minK ? minK : cons._kwh > maxK ? maxK : cons._kwh;
  const issueDate = day(addMonths(comp, 1), c.billingDay);
  const dueDate = addDays(issueDate, c.paymentTermDays);
  if (issueDate <= TODAY && invSeq >= P.invoices) continue; // older history beyond the target volume is treated as pre-migration
  if (issueDate > TODAY) {
    billingSchedule.push({ id: uuid(), orgId: c.orgId, contractId: c.id, competence: comp, plannedIssueDate: issueDate, status: 'PENDING', invoiceId: null });
    continue;
  }
  invSeq++;
  const amount = amountOf(billedK, c._priceCents);
  const id = uuid();
  const customer = customerById.get(c.customerId);
  let status = 'OPEN', paidCents = 0n;
  const pays = [];
  if (dueDate < TODAY || chance(0.3)) {
    const p = customer.paymentProfile;
    const roll = rnd();
    let outcome;
    if (p === 'GOOD') outcome = roll < 0.95 ? 'ON_TIME' : 'LATE';
    else if (p === 'LATE') outcome = roll < 0.45 ? 'ON_TIME' : roll < 0.92 ? 'LATE' : 'UNPAID';
    else if (p === 'DEFAULTER') outcome = comp >= '2026-03' ? (roll < 0.3 ? 'PARTIAL' : 'UNPAID') : (roll < 0.6 ? 'LATE' : 'UNPAID');
    else outcome = comp >= '2026-06' ? 'UNPAID' : 'ON_TIME';
    if (dueDate >= TODAY && outcome !== 'ON_TIME') outcome = 'NONE';
    const method = pick(['PIX', 'BOLETO', 'BOLETO', 'TED']);
    if (outcome === 'ON_TIME' || outcome === 'LATE') {
      const paidDate = outcome === 'ON_TIME' ? addDays(dueDate, -rint(0, 5)) : addDays(dueDate, rint(3, 45));
      if (paidDate <= TODAY) {
        if (chance(0.06)) paymentAttempts.push({ id: uuid(), orgId: c.orgId, invoiceId: id, amount: brl(amount), method, attemptedAt: ts(addDays(paidDate, -2), 9), status: 'FAILED', failureReason: pick(['SALDO_INSUFICIENTE', 'BOLETO_EXPIRADO', 'TIMEOUT_PROVEDOR']) });
        pays.push({ amount, paidAt: ts(paidDate, rint(8, 18), rint(0, 59)), method, late: outcome === 'LATE' });
      } else outcome = 'UNPAID';
    } else if (outcome === 'PARTIAL') {
      const part = divHalfEven(amount * BigInt(rint(30, 70)), 100n);
      pays.push({ amount: part, paidAt: ts(addDays(dueDate, rint(5, 20)), 15), method, late: true });
    }
    for (const p of pays) {
      const pid = uuid();
      const provRef = `PSP-${pid.slice(0, 8).toUpperCase()}`;
      payments.push({ id: pid, orgId: c.orgId, invoiceId: id, customerId: c.customerId, amount: brl(p.amount), method: p.method, paidAt: p.paidAt, providerReference: provRef, status: 'CONFIRMED', reconciled: p.paidAt < ts(addDays(TODAY, -3)), feeAmount: brl(p.method === 'BOLETO' ? 289n : p.method === 'TED' ? 990n : divHalfEven(p.amount * 2n, 1000n) > 15000n ? 15000n : divHalfEven(p.amount * 2n, 1000n)) });
      paidCents += p.amount;
      paymentAttempts.push({ id: uuid(), orgId: c.orgId, invoiceId: id, amount: brl(p.amount), method: p.method, attemptedAt: p.paidAt, status: 'CONFIRMED', failureReason: null, providerReference: provRef });
    }
    status = paidCents >= amount ? 'PAID' : paidCents > 0n ? 'PARTIALLY_PAID' : dueDate < TODAY ? 'OVERDUE' : 'OPEN';
  }
  if (status === 'OPEN' && chance(0.004)) status = 'CANCELLED';
  const number = `NF-${comp.replace('-', '')}-${String(invSeq).padStart(6, '0')}`;
  invoices.push({ id, orgId: c.orgId, number, contractId: c.id, customerId: c.customerId, competence: comp, issueDate, dueDate, amount: brl(amount), paidAmount: brl(paidCents), status, currency: 'BRL' });
  invoiceItems.push({ id: uuid(), invoiceId: id, description: `Energia elétrica contratada – ${comp} (${c.submarket}, ${c.energySource})`, quantityMwh: mwh(billedK), unitPriceBrlMwh: c.priceBrlMwh, amount: brl(amount) });
  billingSchedule.push({ id: uuid(), orgId: c.orgId, contractId: c.id, competence: comp, plannedIssueDate: issueDate, status: 'INVOICED', invoiceId: id });
}

invoices.sort((a, b) => (a.issueDate + a.id).localeCompare(b.issueDate + b.id));
invoices.forEach((inv, i) => { inv.number = `NF-${inv.competence.replace('-', '')}-${String(i + 1).padStart(6, '0')}`; });
billingSchedule.sort((a, b) => (a.plannedIssueDate + a.id).localeCompare(b.plannedIssueDate + b.id));
// ---------- Supplier bills & payments (purchase side), settlements ----------
const supplierBills = [], supplierPayments = [], settlements = [];
const firstInvoiced = invoices.reduce((m, i) => (i.competence < m ? i.competence : m), '9999-12');
for (const c of contracts.filter((c) => c.type === 'PURCHASE')) {
  for (const comp of COMPETENCES) {
    if (!activeIn(c, comp) || comp < firstInvoiced) continue;
    const issue = day(addMonths(comp, 1), 6);
    if (issue > TODAY) continue;
    const amount = amountOf(c._volKwh, c._priceCents);
    const due = addDays(issue, 14);
    const id = uuid();
    const paid = due < TODAY || chance(0.2);
    supplierBills.push({ id, orgId: c.orgId, contractId: c.id, supplierId: c.supplierId, competence: comp, issueDate: issue, dueDate: due, volumeMwh: c.monthlyVolumeMwh, amount: brl(amount), status: paid ? 'PAID' : 'OPEN' });
    if (paid) supplierPayments.push({ id: uuid(), orgId: c.orgId, billId: id, amount: brl(amount), paidAt: ts(addDays(due, -rint(0, 2)), 10), method: 'TED' });
  }
}
const contractById = new Map(contracts.map((c) => [c.id, c]));
const soldIndex = new Map();
for (const r of consumption) { const k = `${r.orgId}|${r.competence}|${contractById.get(r.contractId).submarket}`; soldIndex.set(k, (soldIndex.get(k) ?? 0n) + r._kwh); }
// Monthly energy balance per org/submarket: exposure settled at simulated PLD (CCEE-like, simplified).
for (const org of organizations) {
  for (const comp of COMPETENCES) {
    if (day(addMonths(comp, 2), 1) > TODAY || comp < firstInvoiced) continue;
    for (const sub of ['SE', 'S', 'NE', 'N']) {
      const bought = contracts.filter((c) => c.orgId === org.id && c.type === 'PURCHASE' && c.submarket === sub && activeIn(c, comp)).reduce((s, c) => s + c._volKwh, 0n);
      const sold = soldIndex.get(`${org.id}|${comp}|${sub}`) ?? 0n;
      if (bought === 0n && sold === 0n) continue;
      const net = bought - sold;
      const pld = BigInt(Math.round(Number(pldPrices.find((p) => p.submarket === sub && p.competence === comp).priceBrlMwh) * 100));
      const amount = amountOf(net, pld);
      settlements.push({ id: uuid(), orgId: org.id, competence: comp, submarket: sub, purchasedMwh: mwh(bought), soldMwh: mwh(sold), netPositionMwh: mwh(net < 0n ? net : net), pldBrlMwh: brl(pld), amount: brl(amount), direction: net >= 0n ? 'CREDIT' : 'DEBIT', settledAt: ts(day(addMonths(comp, 2), 15)) });
    }
  }
}

// ---------- CRM: leads, opportunities, activities, tickets, surveys, marketing spend ----------
const STAGES = ['NEW_LEAD', 'QUALIFIED_LEAD', 'CONTACT_ESTABLISHED', 'PROPOSAL', 'NEGOTIATION', 'CONTRACT_SIGNED', 'LOST'];
const leads = [];
for (let i = 0; i < P.leads; i++) {
  const org = weighted(orgWeights);
  const created = addDays('2024-12-01', rint(0, 728));
  const prefix = pick(PREFIX);
  const status = weighted([['NEW', 25], ['QUALIFIED', 30], ['DISQUALIFIED', 25], ['CONVERTED', 20]]);
  leads.push({
    id: uuid(), orgId: org.id, companyName: `${prefix} ${pick(SUFFIX)}`, cnpj: cnpj(), contactName: `${pick(FIRST)} ${pick(LAST)}`, email: `contato${i}@lead.example`, phone: `+55 ${rint(11, 99)} 9${rint(1000, 9999)}-${rint(1000, 9999)}`,
    source: weighted([['INBOUND', 35], ['OUTBOUND', 25], ['INDICACAO', 15], ['EVENTO', 10], ['PARCEIRO', 15]]), segment: SEGMENTS[prefix], submarket: weighted([['SE', 55], ['S', 20], ['NE', 18], ['N', 7]]),
    estimatedMonthlyMwh: mwh(BigInt(rint(120, 3500)) * 1000n), currentDistributorBillBrl: brl(BigInt(rint(40, 900)) * 100000n), status, ownerId: pick(repsOf(org.id)).id, score: null,
    createdAt: ts(created, rint(8, 18)), qualifiedAt: ['QUALIFIED', 'CONVERTED'].includes(status) ? ts(addDays(created, rint(2, 20))) : null, disqualifiedReason: status === 'DISQUALIFIED' ? pick(['Consumo abaixo do mínimo do ACL', 'Contrato vigente com outra comercializadora', 'Sem interesse', 'Inadimplência com distribuidora']) : null,
  });
}
const opportunities = [];
const qualifiedLeads = leads.filter((l) => ['QUALIFIED', 'CONVERTED'].includes(l.status));
for (let i = 0; i < P.opportunities && i < qualifiedLeads.length; i++) {
  const lead = qualifiedLeads[i];
  const created = lead.qualifiedAt.slice(0, 10);
  const finalStage = lead.status === 'CONVERTED' ? weighted([['CONTRACT_SIGNED', 55], ['LOST', 30], ['NEGOTIATION', 15]]) : weighted([['QUALIFIED_LEAD', 15], ['CONTACT_ESTABLISHED', 25], ['PROPOSAL', 25], ['NEGOTIATION', 15], ['LOST', 20]]);
  const path = finalStage === 'LOST' ? STAGES.slice(0, rint(1, 5)).concat('LOST') : STAGES.slice(0, STAGES.indexOf(finalStage) + 1);
  let d = created;
  const history = path.map((stage, k) => { if (k > 0) d = addDays(d, rint(3, 25)); return { stage, at: ts(d < TODAY ? d : TODAY, rint(8, 18)) }; });
  const vol = BigInt(Math.round(Number(lead.estimatedMonthlyMwh) * 1000));
  const price = BigInt(rint(17000, 25000));
  const term = pick([12, 24, 36, 48]);
  const closed = ['CONTRACT_SIGNED', 'LOST'].includes(finalStage);
  opportunities.push({
    id: uuid(), orgId: lead.orgId, leadId: lead.id, customerId: null, title: `ACL ${lead.companyName} – ${term} meses`, stage: finalStage, monthlyVolumeMwh: mwh(vol), proposedPriceBrlMwh: brl(price), termMonths: term,
    estimatedValueBrl: brl(amountOf(vol, price) * BigInt(term)), probabilityPct: { NEW_LEAD: 5, QUALIFIED_LEAD: 10, CONTACT_ESTABLISHED: 20, PROPOSAL: 40, NEGOTIATION: 65, CONTRACT_SIGNED: 100, LOST: 0 }[finalStage],
    ownerId: lead.ownerId, createdAt: history[0].at, closedAt: closed ? history[history.length - 1].at : null, lostReason: finalStage === 'LOST' ? pick(['Preço acima da concorrência', 'Cliente permaneceu no mercado cativo', 'Prazo de contrato', 'Garantias financeiras insuficientes']) : null, stageHistory: history,
  });
}
// Signed opportunities become customers (link to an existing customer of the same org to keep cross-context references valid).
for (const o of opportunities.filter((o) => o.stage === 'CONTRACT_SIGNED')) {
  const cand = customers.filter((c) => c.orgId === o.orgId);
  if (cand.length) o.customerId = pick(cand).id;
}
const activities = [];
for (const o of opportunities) for (let k = 0; k < rint(2, 8); k++) activities.push({ id: uuid(), orgId: o.orgId, opportunityId: o.id, customerId: o.customerId, leadId: o.leadId, type: pick(['CALL', 'EMAIL', 'MEETING', 'PROPOSAL_SENT', 'NOTE']), subject: pick(['Diagnóstico de consumo', 'Envio de proposta', 'Reunião de alinhamento', 'Follow-up de negociação', 'Análise de fatura da distribuidora']), ownerId: o.ownerId, occurredAt: ts(addDays(o.createdAt.slice(0, 10), rint(0, 40)) < TODAY ? addDays(o.createdAt.slice(0, 10), rint(0, 40)) : TODAY, rint(8, 18)), completed: true });
const supportTickets = [], satisfactionSurveys = [], onboardings = [];
for (const c of customers) {
  const n = c.paymentProfile === 'DEFAULTER' || c.status === 'CHURNED' ? rint(3, 8) : rint(0, 4);
  for (let k = 0; k < n; k++) {
    const opened = addDays('2025-01-02', rint(0, 690));
    const priority = weighted([['LOW', 30], ['MEDIUM', 45], ['HIGH', 20], ['CRITICAL', 5]]);
    const slaHours = { LOW: 72, MEDIUM: 48, HIGH: 24, CRITICAL: 8 }[priority];
    const resolvedH = chance(0.85) ? rint(1, Math.round(slaHours * (c.paymentProfile === 'GOOD' ? 1.1 : 1.8))) : null;
    const openedTs = ts(opened, rint(8, 17));
    supportTickets.push({ id: uuid(), orgId: c.orgId, customerId: c.id, subject: pick(['Divergência de volume faturado', 'Segunda via de fatura', 'Dúvida sobre reajuste IPCA', 'Mudança de unidade consumidora', 'Contestação de multa', 'Relatório de consumo']), category: pick(['FATURAMENTO', 'CONTRATO', 'MEDICAO', 'CADASTRO']), priority, status: resolvedH ? 'RESOLVED' : 'OPEN', slaHours, openedAt: openedTs, resolvedAt: resolvedH ? new Date(Date.parse(openedTs) + resolvedH * 3600e3).toISOString().replace('.000', '') : null });
  }
  for (let k = 0; k < rint(1, 5); k++) {
    const base = c.paymentProfile === 'GOOD' ? 8 : c.status === 'CHURNED' ? 4 : 6;
    satisfactionSurveys.push({ id: uuid(), orgId: c.orgId, customerId: c.id, type: pick(['NPS', 'CSAT']), score: Math.max(0, Math.min(10, base + rint(-2, 2))), answeredAt: ts(addDays('2025-01-10', rint(0, 680))), comment: null });
  }
  onboardings.push({ id: uuid(), orgId: c.orgId, customerId: c.id, status: 'COMPLETED', startedAt: c.createdAt, completedAt: ts(addDays(c.createdAt.slice(0, 10), rint(15, 60))), steps: ['DOCUMENTACAO', 'ANALISE_DE_CREDITO', 'MIGRACAO_ACL', 'MODELAGEM_CCEE', 'ATIVACAO'] });
}
const marketingSpend = [];
for (const org of organizations) for (const comp of COMPETENCES) for (const channel of ['INBOUND', 'OUTBOUND', 'EVENTO', 'PARCEIRO']) marketingSpend.push({ orgId: org.id, competence: comp, channel, amount: brl(BigInt(rint(3, 25)) * 100000n * BigInt(ORG_WEIGHTS[organizations.indexOf(org)]) / 10n) });

// ---------- Write ----------
const strip = (rows) => rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !k.startsWith('_'))));
const datasets = { organizations, salesReps, suppliers, pldPrices, customers, contacts, consumerUnits, contracts, consumption, billingSchedule, invoices, invoiceItems, payments, paymentAttempts, supplierBills, supplierPayments, settlements, leads, opportunities, activities, supportTickets, satisfactionSurveys, onboardings, marketingSpend };
mkdirSync(outDir, { recursive: true });
const manifest = { profile: profileName, referenceDate: TODAY, competences: COMPETENCES, prngSeed: 20261204, counts: {} };
for (const [name, rows] of Object.entries(datasets)) {
  writeFileSync(join(outDir, `${name}.json`), JSON.stringify(strip(rows)));
  manifest.counts[name] = rows.length;
}
manifest.demoUsers = DEMO_USERS.map((u) => ({ ...u, orgId: organizations[u.org]?.id })).filter((u) => u.orgId);
writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(JSON.stringify(manifest.counts, null, 1));
