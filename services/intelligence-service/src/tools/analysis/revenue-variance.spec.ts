import { describe, expect, it } from '@jest/globals';
import { Decimal } from '../../common/decimal.js';
import { aggregateInvoices, decomposeRevenue, linearForecast } from './revenue-variance.js';

const d = (v: string) => new Decimal(v);

describe('decomposeRevenue', () => {
  const prev = { ...aggregateInvoices('2026-09', [
    { customerId: 'a', customerName: 'A', amount: d('500'), status: 'PAID' },
    { customerId: 'b', customerName: 'B', amount: d('300'), status: 'PAID' },
    { customerId: 'c', customerName: 'C', amount: d('200'), status: 'PAID' },
    { customerId: 'x', customerName: 'X', amount: d('999'), status: 'CANCELLED' },
  ]), mwh: d('5') };
  const curr = { ...aggregateInvoices('2026-10', [
    { customerId: 'a', customerName: 'A', amount: d('480'), status: 'OPEN' },
    { customerId: 'b', customerName: 'B', amount: d('250'), status: 'PAID' },
  ]), mwh: d('3.5') };

  it('price and volume effects add up exactly to the revenue change', () => {
    const v = decomposeRevenue(prev, curr);
    expect(v.delta.toFixed(2)).toBe('-270.00');
    expect(v.direction).toBe('DOWN');
    const volume = v.drivers.find((x) => x.code === 'VOLUME')!.amount;
    const price = v.drivers.find((x) => x.code === 'PRICE')!.amount;
    expect(volume.plus(price).toFixed(6)).toBe(v.delta.toFixed(6));
    expect(volume.toFixed(2)).toBe('-300.00');
  });

  it('bridges by customer: churned, recurring and invoice count', () => {
    const v = decomposeRevenue(prev, curr);
    expect(v.lostCustomers.map((c) => c.customerId)).toEqual(['c']);
    expect(v.drivers.find((x) => x.code === 'CHURN')!.amount.toFixed(2)).toBe('-200.00');
    expect(v.drivers.find((x) => x.code === 'EXISTING_CUSTOMERS')!.amount.toFixed(2)).toBe('-70.00');
    expect(v.drivers.find((x) => x.code === 'FEWER_INVOICES')!.detail).toContain('3 → 2');
    expect(v.topDecliners[0].customerId).toBe('b');
  });

  it('skips price/volume when volumes are unknown and flags flat months', () => {
    const v = decomposeRevenue({ ...prev, mwh: null }, { ...prev, competence: '2026-10', mwh: null });
    expect(v.drivers.some((x) => x.code === 'VOLUME')).toBe(false);
    expect(v.direction).toBe('FLAT');
  });
});

describe('linearForecast', () => {
  it('extrapolates a least-squares line and never goes negative', () => {
    const pts = linearForecast([{ x: '1', y: d('100') }, { x: '2', y: d('90') }, { x: '3', y: d('80') }], 2);
    expect(pts.map((p) => p.y.toFixed(0))).toEqual(['70', '60']);
    expect(linearForecast([{ x: '1', y: d('10') }, { x: '2', y: d('1') }], 3).every((p) => p.y.gte(0))).toBe(true);
    expect(linearForecast([{ x: '1', y: d('10') }], 3)).toEqual([]);
  });
});
