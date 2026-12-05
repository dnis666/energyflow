import { bandOf, computeHealthScore, engagementScore, paymentScore, satisfactionScore, supportScore } from './health-score.js';

const now = new Date('2026-12-04T12:00:00Z');
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);

describe('health score', () => {
  it('payment component: on-time ratio minus overdue and recent failures', () => {
    expect(paymentScore(null, now)[0]).toBe(70);
    expect(paymentScore({ onTimePaymentCount: 9, latePaymentCount: 1, overdueInvoiceCount: 0, lastFailedPaymentAt: null }, now)[0]).toBe(90);
    expect(paymentScore({ onTimePaymentCount: 9, latePaymentCount: 1, overdueInvoiceCount: 2, lastFailedPaymentAt: daysAgo(10) }, now)[0]).toBe(50);
    expect(paymentScore({ onTimePaymentCount: 0, latePaymentCount: 5, overdueInvoiceCount: 9, lastFailedPaymentAt: null }, now)[0]).toBe(0);
  });

  it('satisfaction component uses last 12 months average × 10', () => {
    expect(satisfactionScore([], now)[0]).toBe(70);
    expect(satisfactionScore([{ type: 'NPS', score: 9, answeredAt: daysAgo(10) }, { type: 'CSAT', score: 7, answeredAt: daysAgo(20) }, { type: 'NPS', score: 0, answeredAt: daysAgo(400) }], now)[0]).toBe(80);
  });

  it('support component penalises breaches and at-risk tickets', () => {
    expect(supportScore([], now)[0]).toBe(100);
    const breached = { openedAt: daysAgo(10), resolvedAt: null, slaHours: 24 };
    const atRisk = { openedAt: new Date(now.getTime() - 20 * 3_600_000), resolvedAt: null, slaHours: 24 };
    const met = { openedAt: daysAgo(30), resolvedAt: daysAgo(29.9), slaHours: 24 };
    expect(supportScore([breached, atRisk, met], now)[0]).toBe(65);
  });

  it('engagement component decays with days since last interaction', () => {
    expect(engagementScore(null, now)[0]).toBe(30);
    expect(engagementScore(daysAgo(5), now)[0]).toBe(100);
    expect(engagementScore(daysAgo(60), now)[0]).toBe(75);
    expect(engagementScore(daysAgo(120), now)[0]).toBe(45);
    expect(engagementScore(daysAgo(400), now)[0]).toBe(15);
  });

  it('renormalises weights when consumption data is unavailable', () => {
    const r = computeHealthScore({
      now,
      payment: { onTimePaymentCount: 10, latePaymentCount: 0, overdueInvoiceCount: 0, lastFailedPaymentAt: null },
      surveys: [{ type: 'NPS', score: 10, answeredAt: daysAgo(1) }],
      tickets: [],
      lastInteractionAt: daysAgo(1),
      consumptionDeviationPct: null,
    });
    expect(r.score).toBe(100);
    expect(r.band).toBe('HEALTHY');
    expect(r.components.find((c) => c.name === 'consumption')!.score).toBeNull();
  });

  it('weights components (0.35/0.25/0.15/0.15/0.10)', () => {
    const r = computeHealthScore({
      now,
      payment: { onTimePaymentCount: 5, latePaymentCount: 5, overdueInvoiceCount: 1, lastFailedPaymentAt: null },
      surveys: [{ type: 'NPS', score: 6, answeredAt: daysAgo(1) }],
      tickets: [],
      lastInteractionAt: null,
      consumptionDeviationPct: 25,
    });
    // 0.35*35 + 0.25*60 + 0.15*100 + 0.15*30 + 0.10*40 = 50.75
    expect(r.score).toBe(51);
    expect(r.band).toBe('ATTENTION');
  });

  it('maps bands', () => {
    expect(bandOf(70)).toBe('HEALTHY');
    expect(bandOf(69)).toBe('ATTENTION');
    expect(bandOf(40)).toBe('ATTENTION');
    expect(bandOf(39)).toBe('AT_RISK');
  });
});
