import { slaStatus, type SlaTicket } from './sla.js';

export interface HealthInput {
  now: Date;
  payment: {
    onTimePaymentCount: number;
    latePaymentCount: number;
    overdueInvoiceCount: number;
    lastFailedPaymentAt: Date | null;
  } | null;
  surveys: { type: string; score: number; answeredAt: Date }[];
  tickets: SlaTicket[];
  lastInteractionAt: Date | null;
  /** Consumption deviation vs contracted volume, in percent. null = not available. */
  consumptionDeviationPct: number | null;
}

export const HEALTH_WEIGHTS = { payment: 0.35, satisfaction: 0.25, support: 0.15, engagement: 0.15, consumption: 0.1 } as const;
export type HealthComponent = keyof typeof HEALTH_WEIGHTS;
export type HealthBand = 'HEALTHY' | 'ATTENTION' | 'AT_RISK';

export interface HealthScore {
  score: number;
  band: HealthBand;
  components: { name: HealthComponent; weight: number; score: number | null; detail: string }[];
}

const DAY = 86_400_000;
const clamp = (v: number) => Math.max(0, Math.min(100, Math.round(v)));

export function paymentScore(p: HealthInput['payment'], now: Date): [number, string] {
  if (!p) return [70, 'no financial history (neutral 70)'];
  const paid = p.onTimePaymentCount + p.latePaymentCount;
  let s = paid ? (100 * p.onTimePaymentCount) / paid : 70;
  s -= 15 * p.overdueInvoiceCount;
  const recentFailure = p.lastFailedPaymentAt && now.getTime() - p.lastFailedPaymentAt.getTime() <= 90 * DAY;
  if (recentFailure) s -= 10;
  return [clamp(s), `${p.onTimePaymentCount}/${paid} paid on time, ${p.overdueInvoiceCount} overdue${recentFailure ? ', failed payment in last 90d' : ''}`];
}

export function satisfactionScore(surveys: HealthInput['surveys'], now: Date): [number, string] {
  const recent = surveys.filter((s) => now.getTime() - s.answeredAt.getTime() <= 365 * DAY);
  if (!recent.length) return [70, 'no NPS/CSAT answers in last 12 months (neutral 70)'];
  const avg = recent.reduce((a, s) => a + s.score, 0) / recent.length;
  return [clamp(avg * 10), `average ${avg.toFixed(1)}/10 over ${recent.length} answers`];
}

export function supportScore(tickets: SlaTicket[], now: Date): [number, string] {
  const recent = tickets.filter((t) => now.getTime() - t.openedAt.getTime() <= 180 * DAY);
  const statuses = recent.map((t) => slaStatus(t, now));
  const breached = statuses.filter((s) => s === 'BREACHED').length;
  const atRisk = statuses.filter((s) => s === 'AT_RISK').length;
  return [clamp(100 - 25 * breached - 10 * atRisk), `${recent.length} tickets in 180d, ${breached} SLA breached, ${atRisk} at risk`];
}

export function engagementScore(last: Date | null, now: Date): [number, string] {
  if (!last) return [30, 'no recorded interaction'];
  const days = Math.floor((now.getTime() - last.getTime()) / DAY);
  const s = days <= 30 ? 100 : days <= 90 ? 75 : days <= 180 ? 45 : 15;
  return [s, `last interaction ${days} days ago`];
}

export function consumptionScore(dev: number | null): [number | null, string] {
  if (dev == null) return [null, 'consumption data not available to this service (weight redistributed)'];
  const a = Math.abs(dev);
  return [a <= 10 ? 100 : a <= 20 ? 70 : a <= 35 ? 40 : 10, `deviation ${dev.toFixed(1)}% vs contracted volume`];
}

export const bandOf = (score: number): HealthBand => (score >= 70 ? 'HEALTHY' : score >= 40 ? 'ATTENTION' : 'AT_RISK');

/** Weighted 0-100 health score; components without data are excluded and weights renormalised. */
export function computeHealthScore(input: HealthInput): HealthScore {
  const parts: [HealthComponent, [number | null, string]][] = [
    ['payment', paymentScore(input.payment, input.now)],
    ['satisfaction', satisfactionScore(input.surveys, input.now)],
    ['support', supportScore(input.tickets, input.now)],
    ['engagement', engagementScore(input.lastInteractionAt, input.now)],
    ['consumption', consumptionScore(input.consumptionDeviationPct)],
  ];
  let weighted = 0;
  let weights = 0;
  for (const [name, [s]] of parts) {
    if (s == null) continue;
    weighted += HEALTH_WEIGHTS[name] * s;
    weights += HEALTH_WEIGHTS[name];
  }
  const score = clamp(weights ? weighted / weights : 0);
  return {
    score,
    band: bandOf(score),
    components: parts.map(([name, [s, detail]]) => ({ name, weight: HEALTH_WEIGHTS[name], score: s, detail })),
  };
}
