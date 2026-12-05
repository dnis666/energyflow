import { Decimal } from '../common/decimal.js';
import * as F from './formulas.js';

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const FROM = d('2026-01-01');
const TO = new Date('2026-12-31T23:59:59.999Z');

describe('growth formulas', () => {
  it('lead conversion uses leads created in the period as the cohort', () => {
    const r = F.leadConversion(
      [
        { createdAt: d('2026-02-01'), status: 'CONVERTED' },
        { createdAt: d('2026-03-01'), status: 'QUALIFIED' },
        { createdAt: d('2026-04-01'), status: 'DISQUALIFIED' },
        { createdAt: d('2026-05-01'), status: 'NEW' },
        { createdAt: d('2025-05-01'), status: 'CONVERTED' },
      ],
      FROM,
      TO,
    );
    expect(r.leads).toBe(4);
    expect(r.conversionRate!.toString()).toBe('0.25');
    expect(r.qualificationRate!.toString()).toBe('0.5');
    expect(F.leadConversion([], FROM, TO).conversionRate).toBeNull();
  });

  const closed: F.ClosedOpp[] = [
    { stage: 'CONTRACT_SIGNED', createdAt: d('2026-01-01'), closedAt: d('2026-01-31') },
    { stage: 'CONTRACT_SIGNED', createdAt: d('2026-02-01'), closedAt: d('2026-03-13') },
    { stage: 'CONTRACT_SIGNED', createdAt: d('2026-03-01'), closedAt: d('2026-05-30') },
    { stage: 'LOST', createdAt: d('2026-01-01'), closedAt: d('2026-02-01') },
    { stage: 'CONTRACT_SIGNED', createdAt: d('2025-01-01'), closedAt: d('2025-06-01') },
    { stage: 'PROPOSAL', createdAt: d('2026-01-01'), closedAt: null },
  ];

  it('win rate counts deals closed in the period', () => {
    const r = F.winRate(closed, FROM, TO);
    expect(r).toMatchObject({ won: 3, lost: 1 });
    expect(r.winRate!.toString()).toBe('0.75');
  });

  it('sales cycle reports average and median days created→signed', () => {
    expect(F.salesCycle(closed, FROM, TO)).toEqual({ deals: 3, averageDays: 53.3, medianDays: 40 });
    expect(F.median([4, 1, 3, 2])).toBe(2.5);
    expect(F.salesCycle([], FROM, TO)).toEqual({ deals: 0, averageDays: null, medianDays: null });
  });

  it('pipeline value is weighted by stage probability', () => {
    const r = F.pipelineValue([
      { stage: 'PROPOSAL', estimatedValueBrl: '1000.00' },
      { stage: 'NEGOTIATION', estimatedValueBrl: '2000.00' },
      { stage: 'NEW_LEAD', estimatedValueBrl: '100.00' },
    ]);
    expect(r.unweighted.toFixed(2)).toBe('3100.00');
    expect(r.weighted.toFixed(2)).toBe('1705.00');
    expect(r.openOpportunities).toBe(3);
    expect(r.byStage.find((s) => s.stage === 'NEGOTIATION')!.weighted.toFixed(2)).toBe('1300.00');
  });

  it('CAC divides marketing spend by new customers without float drift', () => {
    const r = F.cac(['0.10', '0.20', '1000.00'], 3);
    expect(r.marketingSpend.toFixed(2)).toBe('1000.30');
    expect(r.cac!.toFixed(2)).toBe('333.43');
    expect(F.cac(['10.00'], 0).cac).toBeNull();
  });

  it('churn rate = churned in period / active at start; monthly = linear split', () => {
    const r = F.churn(
      [
        { createdAt: d('2024-01-01'), churnedAt: null },
        { createdAt: d('2024-01-01'), churnedAt: d('2026-06-30') },
        { createdAt: d('2024-01-01'), churnedAt: d('2025-06-30') },
        { createdAt: d('2026-03-01'), churnedAt: d('2026-09-01') },
        { createdAt: d('2024-06-01'), churnedAt: null },
      ],
      FROM,
      TO,
    );
    expect(r).toMatchObject({ activeAtStart: 3, churned: 1, months: 12 });
    expect(r.churnRate!.toFixed(4)).toBe('0.3333');
    expect(r.monthlyChurnRate!.toFixed(6)).toBe('0.027778');
  });

  it('NRR and GRR compare the start cohort revenue with its end revenue', () => {
    const r = F.revenueRetention(
      new Map([['a', '100.00'], ['b', '100.00'], ['c', '50.00']]),
      new Map([['a', '150.00'], ['b', '60.00'], ['d', '999.00']]),
    );
    expect(r.cohortCustomers).toBe(3);
    expect(r.startRevenue.toFixed(2)).toBe('250.00');
    expect(r.nrr!.toFixed(4)).toBe('0.8400');
    expect(r.grr!.toFixed(4)).toBe('0.6400');
  });

  it('ARPA is revenue per billed customer-month', () => {
    const r = F.arpa([
      { customerId: 'a', competence: '2026-01', amount: '100.00' },
      { customerId: 'a', competence: '2026-01', amount: '50.00' },
      { customerId: 'a', competence: '2026-02', amount: '150.00' },
      { customerId: 'b', competence: '2026-01', amount: '300.00' },
    ]);
    expect(r.customerMonths).toBe(3);
    expect(r.arpaMonthly!.toFixed(2)).toBe('200.00');
  });

  it('LTV = ARPA × margin × lifetime (1/churn, capped)', () => {
    expect(F.ltv(new Decimal('200'), '0.15', new Decimal('0.02')).ltv!.toFixed(2)).toBe('1500.00');
    const capped = F.ltv(new Decimal('200'), '0.15', new Decimal('0'));
    expect(capped.lifetimeMonths!.toNumber()).toBe(120);
    expect(capped.ltv!.toFixed(2)).toBe('3600.00');
    expect(F.ltv(null, '0.15', null).ltv).toBeNull();
  });

  it('forecasts recurring contract revenue plus weighted pipeline', () => {
    const rows = F.revenueForecast(
      d('2026-12-04'),
      3,
      [{ startDate: d('2026-01-01'), endDate: d('2027-01-31'), monthlyVolumeMwh: '100.000', priceBrlMwh: '200.00' }],
      [
        { stage: 'NEGOTIATION', monthlyVolumeMwh: '10.000', proposedPriceBrlMwh: '100.00', termMonths: 12, startDate: null },
        { stage: 'PROPOSAL', monthlyVolumeMwh: '10.000', proposedPriceBrlMwh: '100.00', termMonths: 1, startDate: d('2027-03-01') },
        { stage: 'LOST', monthlyVolumeMwh: '10.000', proposedPriceBrlMwh: '100.00', termMonths: 12, startDate: null },
      ],
    );
    expect(rows.map((r) => r.competence)).toEqual(['2027-01', '2027-02', '2027-03']);
    expect(rows.map((r) => r.recurring.toFixed(2))).toEqual(['20000.00', '0.00', '0.00']);
    expect(rows.map((r) => r.pipelineWeighted.toFixed(2))).toEqual(['0.00', '650.00', '1050.00']);
    expect(rows[0].total.toFixed(2)).toBe('20000.00');
  });

  it('last closed competence leaves room for the billing cycle', () => {
    expect(F.lastClosedCompetence(d('2026-12-04'))).toBe('2026-10');
    expect(F.lastClosedCompetence(d('2026-12-28'))).toBe('2026-11');
  });
});
