export interface ChurnRiskInput {
  overdueInvoiceCount: number;
  overdueAmount: string;
  onTimePaymentCount: number;
  latePaymentCount: number;
  recentFailedPayment: boolean;
  latestNps: number | null;
  slaBreaches180d: number;
  daysSinceLastInteraction: number | null;
  daysToContractEnd: number | null;
  hasRenewalOpportunity: boolean;
  healthScore: number;
}

export interface RiskFactor {
  code: string;
  weight: number;
  explanation: string;
}

export type RiskLevel = 'HIGH' | 'MEDIUM' | 'LOW';

export function churnRiskFactors(i: ChurnRiskInput): RiskFactor[] {
  const f: RiskFactor[] = [];
  if (i.overdueInvoiceCount > 0) f.push({ code: 'OVERDUE_INVOICES', weight: 30, explanation: `${i.overdueInvoiceCount} overdue invoice(s), R$ ${i.overdueAmount} outstanding` });
  const paid = i.onTimePaymentCount + i.latePaymentCount;
  if (paid >= 3 && i.latePaymentCount / paid > 0.3) f.push({ code: 'LATE_PAYMENTS', weight: 15, explanation: `${i.latePaymentCount} of ${paid} payments made after due date` });
  if (i.recentFailedPayment) f.push({ code: 'FAILED_PAYMENT', weight: 10, explanation: 'payment attempt failed in the last 90 days' });
  if (i.latestNps != null && i.latestNps <= 6) f.push({ code: 'DETRACTOR', weight: 15, explanation: `latest NPS answer is ${i.latestNps} (detractor)` });
  if (i.slaBreaches180d >= 2) f.push({ code: 'SLA_BREACHES', weight: 10, explanation: `${i.slaBreaches180d} support SLA breaches in 180 days` });
  if (i.daysSinceLastInteraction == null || i.daysSinceLastInteraction > 90) {
    f.push({ code: 'LOW_ENGAGEMENT', weight: 10, explanation: i.daysSinceLastInteraction == null ? 'no recorded interaction' : `no interaction for ${i.daysSinceLastInteraction} days` });
  }
  if (i.daysToContractEnd != null && i.daysToContractEnd <= 120 && !i.hasRenewalOpportunity) {
    f.push({ code: 'CONTRACT_EXPIRING', weight: 20, explanation: `contract ends in ${i.daysToContractEnd} days with no renewal opportunity` });
  }
  if (i.healthScore < 40) f.push({ code: 'LOW_HEALTH_SCORE', weight: 10, explanation: `health score ${i.healthScore}` });
  return f;
}

export function churnRisk(i: ChurnRiskInput): { score: number; level: RiskLevel; factors: RiskFactor[] } {
  const factors = churnRiskFactors(i);
  const score = Math.min(100, factors.reduce((s, x) => s + x.weight, 0));
  return { score, level: score >= 50 ? 'HIGH' : score >= 25 ? 'MEDIUM' : 'LOW', factors };
}
