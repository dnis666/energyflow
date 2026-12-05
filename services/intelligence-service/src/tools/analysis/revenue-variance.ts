import { brl, Decimal, num, ZERO } from '../../common/decimal.js';

export interface CustomerRevenue {
  customerId: string;
  name?: string;
  revenue: Decimal;
}

export interface MonthAggregate {
  competence: string;
  revenue: Decimal;
  invoiceCount: number | null;
  mwh: Decimal | null;
  customers?: CustomerRevenue[];
}

export interface Driver {
  code: 'VOLUME' | 'PRICE' | 'FEWER_INVOICES' | 'CHURN' | 'NEW_CUSTOMERS' | 'EXISTING_CUSTOMERS';
  amount: Decimal;
  detail: string;
}

export interface RevenueVariance {
  current: MonthAggregate;
  previous: MonthAggregate;
  delta: Decimal;
  deltaPct: Decimal | null;
  direction: 'DOWN' | 'UP' | 'FLAT';
  avgPriceCurrent: Decimal | null;
  avgPricePrevious: Decimal | null;
  drivers: Driver[];
  lostCustomers: CustomerRevenue[];
  newCustomers: CustomerRevenue[];
  topDecliners: { customerId: string; name?: string; previous: Decimal; current: Decimal; delta: Decimal }[];
}

/**
 * Price/volume decomposition (ΔR = (V1−V0)·P0 + (P1−P0)·V1, exact by construction) plus a
 * customer-level bridge: churned customers (billed last month, not this month), new customers
 * and the change among customers billed in both months.
 */
export function decomposeRevenue(previous: MonthAggregate, current: MonthAggregate): RevenueVariance {
  const delta = current.revenue.minus(previous.revenue);
  const deltaPct = previous.revenue.isZero() ? null : delta.div(previous.revenue).times(100);
  const direction = delta.abs().lte(previous.revenue.abs().times(0.001)) ? 'FLAT' : delta.isNegative() ? 'DOWN' : 'UP';
  const drivers: Driver[] = [];
  let avgPriceCurrent: Decimal | null = null;
  let avgPricePrevious: Decimal | null = null;

  if (previous.mwh && current.mwh && previous.mwh.gt(0) && current.mwh.gt(0)) {
    avgPricePrevious = previous.revenue.div(previous.mwh);
    avgPriceCurrent = current.revenue.div(current.mwh);
    const volumeEffect = current.mwh.minus(previous.mwh).times(avgPricePrevious);
    const priceEffect = avgPriceCurrent.minus(avgPricePrevious).times(current.mwh);
    drivers.push({ code: 'VOLUME', amount: volumeEffect, detail: `volume faturado ${num(previous.mwh, 3)} → ${num(current.mwh, 3)} MWh` });
    drivers.push({ code: 'PRICE', amount: priceEffect, detail: `preço médio ${brl(avgPricePrevious)} → ${brl(avgPriceCurrent)} por MWh` });
  }

  if (previous.invoiceCount != null && current.invoiceCount != null && current.invoiceCount !== previous.invoiceCount) {
    const avgTicket = previous.invoiceCount > 0 ? previous.revenue.div(previous.invoiceCount) : ZERO;
    drivers.push({
      code: 'FEWER_INVOICES',
      amount: avgTicket.times(current.invoiceCount - previous.invoiceCount),
      detail: `faturas emitidas ${previous.invoiceCount} → ${current.invoiceCount} (ticket médio anterior ${brl(avgTicket)})`,
    });
  }

  const lostCustomers: CustomerRevenue[] = [];
  const newCustomers: CustomerRevenue[] = [];
  const topDecliners: RevenueVariance['topDecliners'] = [];
  if (previous.customers && current.customers) {
    const prev = new Map(previous.customers.map((c) => [c.customerId, c]));
    const curr = new Map(current.customers.map((c) => [c.customerId, c]));
    for (const c of previous.customers) if (!curr.has(c.customerId)) lostCustomers.push(c);
    for (const c of current.customers) if (!prev.has(c.customerId)) newCustomers.push(c);
    let existingDelta = ZERO;
    for (const c of current.customers) {
      const p = prev.get(c.customerId);
      if (!p) continue;
      const d = c.revenue.minus(p.revenue);
      existingDelta = existingDelta.plus(d);
      topDecliners.push({ customerId: c.customerId, name: c.name ?? p.name, previous: p.revenue, current: c.revenue, delta: d });
    }
    lostCustomers.sort((a, b) => b.revenue.comparedTo(a.revenue));
    newCustomers.sort((a, b) => b.revenue.comparedTo(a.revenue));
    topDecliners.sort((a, b) => a.delta.comparedTo(b.delta));
    const lost = lostCustomers.reduce((s, c) => s.plus(c.revenue), ZERO);
    const gained = newCustomers.reduce((s, c) => s.plus(c.revenue), ZERO);
    drivers.push({ code: 'CHURN', amount: lost.negated(), detail: `${lostCustomers.length} cliente(s) faturado(s) no mês anterior sem fatura no mês atual` });
    if (newCustomers.length) drivers.push({ code: 'NEW_CUSTOMERS', amount: gained, detail: `${newCustomers.length} cliente(s) novo(s) faturado(s)` });
    drivers.push({ code: 'EXISTING_CUSTOMERS', amount: existingDelta, detail: 'variação entre clientes faturados nos dois meses' });
  }

  return {
    current,
    previous,
    delta,
    deltaPct,
    direction,
    avgPriceCurrent,
    avgPricePrevious,
    drivers,
    lostCustomers,
    newCustomers,
    topDecliners: topDecliners.filter((d) => d.delta.isNegative()).slice(0, 5),
  };
}

export function aggregateInvoices(
  competence: string,
  invoices: { customerId?: string; customerName?: string; amount: Decimal | null; status?: string }[],
): MonthAggregate {
  const valid = invoices.filter((i) => i.amount && i.status !== 'CANCELLED' && i.status !== 'CANCELED');
  const byCustomer = new Map<string, CustomerRevenue>();
  let revenue = ZERO;
  for (const inv of valid) {
    revenue = revenue.plus(inv.amount!);
    const key = inv.customerId ?? 'unknown';
    const c = byCustomer.get(key) ?? { customerId: key, name: inv.customerName, revenue: ZERO };
    c.revenue = c.revenue.plus(inv.amount!);
    byCustomer.set(key, c);
  }
  return { competence, revenue, invoiceCount: valid.length, mwh: null, customers: [...byCustomer.values()] };
}

export function linearForecast(values: { x: string; y: Decimal }[], horizon: number): { x: number; y: Decimal }[] {
  const n = values.length;
  if (n < 2) return [];
  const xs = values.map((_, i) => i);
  const meanX = xs.reduce((a, b) => a + b, 0) / n;
  const meanY = values.reduce((s, v) => s.plus(v.y), new Decimal(0)).div(n);
  let num = new Decimal(0);
  let den = new Decimal(0);
  for (let i = 0; i < n; i++) {
    num = num.plus(new Decimal(xs[i] - meanX).times(values[i].y.minus(meanY)));
    den = den.plus(new Decimal(xs[i] - meanX).pow(2));
  }
  const slope = den.isZero() ? new Decimal(0) : num.div(den);
  const intercept = meanY.minus(slope.times(meanX));
  return Array.from({ length: horizon }, (_, h) => ({ x: n + h, y: Decimal.max(0, intercept.plus(slope.times(n + h))) }));
}
