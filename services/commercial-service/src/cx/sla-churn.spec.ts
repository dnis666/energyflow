import { churnRisk } from './churn-risk.js';
import { satisfactionSummary } from './cx-operations.service.js';
import { onboardingStatusFromSteps } from './onboarding-steps.js';
import { slaDueAt, slaStatus } from './sla.js';

const opened = new Date('2026-12-01T00:00:00Z');
const h = (n: number) => new Date(opened.getTime() + n * 3_600_000);

describe('SLA status', () => {
  const t = { openedAt: opened, slaHours: 24, resolvedAt: null };
  it('computes due date', () => expect(slaDueAt(t).toISOString()).toBe('2026-12-02T00:00:00.000Z'));
  it('open tickets: on track, at risk (<25% left) and breached', () => {
    expect(slaStatus(t, h(10))).toBe('ON_TRACK');
    expect(slaStatus(t, h(19))).toBe('AT_RISK');
    expect(slaStatus(t, h(25))).toBe('BREACHED');
  });
  it('resolved tickets: met or breached', () => {
    expect(slaStatus({ ...t, resolvedAt: h(23) }, h(100))).toBe('MET');
    expect(slaStatus({ ...t, resolvedAt: h(30) }, h(100))).toBe('BREACHED');
  });
});

describe('churn risk', () => {
  const base = {
    overdueInvoiceCount: 0, overdueAmount: '0.00', onTimePaymentCount: 10, latePaymentCount: 0, recentFailedPayment: false, latestNps: 9,
    slaBreaches180d: 0, daysSinceLastInteraction: 10, daysToContractEnd: 400, hasRenewalOpportunity: false, healthScore: 85,
  };
  it('low risk without factors', () => expect(churnRisk(base)).toEqual({ score: 0, level: 'LOW', factors: [] }));
  it('accumulates explained factors', () => {
    const r = churnRisk({ ...base, overdueInvoiceCount: 2, overdueAmount: '1500.00', latestNps: 4, daysToContractEnd: 60, daysSinceLastInteraction: null });
    expect(r.factors.map((f) => f.code)).toEqual(['OVERDUE_INVOICES', 'DETRACTOR', 'LOW_ENGAGEMENT', 'CONTRACT_EXPIRING']);
    expect(r.score).toBe(75);
    expect(r.level).toBe('HIGH');
    expect(r.factors[0].explanation).toContain('R$ 1500.00');
  });
  it('renewal opportunity removes the expiring-contract factor', () => {
    expect(churnRisk({ ...base, daysToContractEnd: 30, hasRenewalOpportunity: true }).factors).toHaveLength(0);
  });
  it('medium band and late payment ratio', () => {
    const r = churnRisk({ ...base, onTimePaymentCount: 2, latePaymentCount: 3, recentFailedPayment: true, slaBreaches180d: 2 });
    expect(r.score).toBe(35);
    expect(r.level).toBe('MEDIUM');
  });
});

describe('satisfaction summary', () => {
  it('computes NPS (promoters − detractors) and CSAT', () => {
    const r = satisfactionSummary([
      { type: 'NPS', score: 10 }, { type: 'NPS', score: 9 }, { type: 'NPS', score: 7 }, { type: 'NPS', score: 3 },
      { type: 'CSAT', score: 8 }, { type: 'CSAT', score: 6 },
    ]);
    expect(r.nps).toEqual({ responses: 4, promoters: 2, passives: 1, detractors: 1, score: 25 });
    expect(r.csat).toEqual({ responses: 2, averageScore: 7, satisfiedPct: 50 });
    expect(satisfactionSummary([]).nps.score).toBeNull();
  });
});

describe('onboarding status', () => {
  it('derives status from steps', () => {
    expect(onboardingStatusFromSteps([{ status: 'PENDING' }, { status: 'PENDING' }])).toBe('NOT_STARTED');
    expect(onboardingStatusFromSteps([{ status: 'DONE' }, { status: 'PENDING' }])).toBe('IN_PROGRESS');
    expect(onboardingStatusFromSteps([{ status: 'DONE' }, { status: 'SKIPPED' }])).toBe('COMPLETED');
  });
});
