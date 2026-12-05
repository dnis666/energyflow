import { Decimal, dec, type DecimalLike, ZERO } from '../common/decimal.js';
import { addCompetence, competenceOf, daysBetween, monthsDiff } from '../common/dates.js';
import { OPEN_STAGES, type Stage, STAGE_PROBABILITY } from '../pipeline/stages.js';

const inRange = (d: Date | null | undefined, from: Date, to: Date): boolean => !!d && d >= from && d <= to;
const div = (a: Decimal, b: Decimal): Decimal | null => (b.isZero() ? null : a.div(b));

export interface LeadLite {
  createdAt: Date;
  status: string;
  qualifiedAt?: Date | null;
}

/** Leads created in [from, to]; conversion = CONVERTED / created, qualification = (QUALIFIED|CONVERTED) / created. */
export function leadConversion(leads: LeadLite[], from: Date, to: Date) {
  const cohort = leads.filter((l) => inRange(l.createdAt, from, to));
  const converted = cohort.filter((l) => l.status === 'CONVERTED').length;
  const qualified = cohort.filter((l) => l.status === 'QUALIFIED' || l.status === 'CONVERTED').length;
  const total = new Decimal(cohort.length);
  return {
    leads: cohort.length,
    qualified,
    converted,
    conversionRate: div(new Decimal(converted), total),
    qualificationRate: div(new Decimal(qualified), total),
  };
}

export interface ClosedOpp {
  stage: Stage;
  createdAt: Date;
  closedAt: Date | null;
}

/** Among opportunities closed in [from, to]: won / (won + lost). */
export function winRate(opps: ClosedOpp[], from: Date, to: Date) {
  const closed = opps.filter((o) => inRange(o.closedAt, from, to));
  const won = closed.filter((o) => o.stage === 'CONTRACT_SIGNED').length;
  const lost = closed.filter((o) => o.stage === 'LOST').length;
  return { won, lost, winRate: div(new Decimal(won), new Decimal(won + lost)) };
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Days from creation to CONTRACT_SIGNED for deals won in [from, to]. */
export function salesCycle(opps: ClosedOpp[], from: Date, to: Date) {
  const days = opps
    .filter((o) => o.stage === 'CONTRACT_SIGNED' && inRange(o.closedAt, from, to))
    .map((o) => daysBetween(o.createdAt, o.closedAt as Date));
  const avg = days.length ? days.reduce((a, b) => a + b, 0) / days.length : null;
  const med = median(days);
  return {
    deals: days.length,
    averageDays: avg == null ? null : new Decimal(avg).toDecimalPlaces(1).toNumber(),
    medianDays: med == null ? null : new Decimal(med).toDecimalPlaces(1).toNumber(),
  };
}

export interface PipelineOpp {
  stage: Stage;
  estimatedValueBrl: DecimalLike;
}

/** Open opportunities only. weighted = Σ value × probability(stage). */
export function pipelineValue(opps: PipelineOpp[], probabilities: Record<Stage, number> = STAGE_PROBABILITY) {
  const byStage = OPEN_STAGES.map((stage) => {
    const rows = opps.filter((o) => o.stage === stage);
    const unweighted = rows.reduce((s, o) => s.plus(dec(o.estimatedValueBrl)), ZERO);
    const weighted = unweighted.mul(probabilities[stage]).div(100);
    return { stage, count: rows.length, probabilityPct: probabilities[stage], unweighted, weighted };
  });
  return {
    openOpportunities: byStage.reduce((s, r) => s + r.count, 0),
    unweighted: byStage.reduce((s, r) => s.plus(r.unweighted), ZERO),
    weighted: byStage.reduce((s, r) => s.plus(r.weighted), ZERO),
    byStage,
  };
}

/** CAC = marketing spend in period / new customers acquired in period. */
export function cac(spend: DecimalLike[], newCustomers: number) {
  const total = spend.reduce<Decimal>((s, v) => s.plus(dec(v)), ZERO);
  return { marketingSpend: total, newCustomers, cac: div(total, new Decimal(newCustomers)) };
}

export interface CustomerLife {
  createdAt: Date;
  churnedAt: Date | null;
}

/**
 * Customer churn in [from, to]: churned during the period / customers active at period start.
 * Monthly rate = period rate / months in period (linear approximation).
 */
export function churn(customers: CustomerLife[], from: Date, to: Date) {
  const activeAtStart = customers.filter((c) => c.createdAt < from && (!c.churnedAt || c.churnedAt >= from)).length;
  const churned = customers.filter((c) => c.createdAt < from && inRange(c.churnedAt, from, to)).length;
  const months = Math.max(1, monthsDiff(competenceOf(from), competenceOf(to)) + 1);
  const rate = div(new Decimal(churned), new Decimal(activeAtStart));
  return { activeAtStart, churned, months, churnRate: rate, monthlyChurnRate: rate ? rate.div(months) : null };
}

/**
 * Revenue retention between a start month S and end month E, for the cohort of customers billed in S.
 * NRR = Σ rev_E / Σ rev_S ; GRR = Σ min(rev_E, rev_S) / Σ rev_S.
 */
export function revenueRetention(start: Map<string, DecimalLike>, end: Map<string, DecimalLike>) {
  let base = ZERO;
  let net = ZERO;
  let gross = ZERO;
  for (const [customerId, s] of start) {
    const sv = dec(s);
    if (sv.lte(0)) continue;
    const ev = dec(end.get(customerId) ?? 0);
    base = base.plus(sv);
    net = net.plus(ev);
    gross = gross.plus(Decimal.min(sv, ev));
  }
  return { cohortCustomers: [...start.values()].filter((v) => dec(v).gt(0)).length, startRevenue: base, endRevenue: net, nrr: div(net, base), grr: div(gross, base) };
}

export interface RevenueRow {
  customerId: string;
  competence: string;
  amount: DecimalLike;
}

/** Average monthly gross revenue per billed customer-month. */
export function arpa(rows: RevenueRow[]) {
  const total = rows.reduce<Decimal>((s, r) => s.plus(dec(r.amount)), ZERO);
  const customerMonths = new Set(rows.map((r) => `${r.customerId}|${r.competence}`)).size;
  return { revenue: total, customerMonths, arpaMonthly: div(total, new Decimal(customerMonths)) };
}

export const MAX_LIFETIME_MONTHS = 120;

/** LTV = ARPA × gross margin × expected lifetime (1 / monthly churn, capped). */
export function ltv(arpaMonthly: Decimal | null, grossMargin: DecimalLike, monthlyChurn: Decimal | null, capMonths = MAX_LIFETIME_MONTHS) {
  if (!arpaMonthly) return { lifetimeMonths: null, ltv: null };
  const lifetime = !monthlyChurn || monthlyChurn.isZero() ? new Decimal(capMonths) : Decimal.min(new Decimal(1).div(monthlyChurn), capMonths);
  return { lifetimeMonths: lifetime, ltv: arpaMonthly.mul(dec(grossMargin)).mul(lifetime) };
}

export interface ForecastContract {
  startDate: Date;
  endDate: Date;
  monthlyVolumeMwh: DecimalLike;
  priceBrlMwh: DecimalLike;
}

export interface ForecastOpp {
  stage: Stage;
  monthlyVolumeMwh: DecimalLike | null;
  proposedPriceBrlMwh: DecimalLike | null;
  termMonths: number | null;
  startDate: Date | null;
}

/**
 * Monthly revenue forecast for `months` competences after the reference month:
 * recurring = Σ active contracts (volume × price) for months inside [start, end];
 * pipeline  = Σ open opportunities (volume × price × stage probability) for months inside
 *             [expected start, expected start + term - 1]; expected start = startDate or reference + 2 months.
 */
export function revenueForecast(
  reference: Date,
  months: number,
  contracts: ForecastContract[],
  opps: ForecastOpp[],
  probabilities: Record<Stage, number> = STAGE_PROBABILITY,
) {
  const first = addCompetence(competenceOf(reference), 1);
  const defaultStart = addCompetence(competenceOf(reference), 2);
  const comps = Array.from({ length: months }, (_, i) => addCompetence(first, i));
  return comps.map((comp) => {
    const recurring = contracts
      .filter((c) => competenceOf(c.startDate) <= comp && competenceOf(c.endDate) >= comp)
      .reduce((s, c) => s.plus(dec(c.monthlyVolumeMwh).mul(dec(c.priceBrlMwh))), ZERO);
    const pipeline = opps
      .filter((o) => OPEN_STAGES.includes(o.stage) && o.monthlyVolumeMwh && o.proposedPriceBrlMwh)
      .filter((o) => {
        const start = o.startDate ? competenceOf(o.startDate) : defaultStart;
        const end = addCompetence(start, (o.termMonths ?? 12) - 1);
        return start <= comp && end >= comp;
      })
      .reduce((s, o) => s.plus(dec(o.monthlyVolumeMwh).mul(dec(o.proposedPriceBrlMwh)).mul(probabilities[o.stage]).div(100)), ZERO);
    return { competence: comp, recurring, pipelineWeighted: pipeline, total: recurring.plus(pipeline) };
  });
}

/** Last competence whose billing is considered closed: competence + 1 month + 28 days <= reference. */
export function lastClosedCompetence(reference: Date): string {
  const ref = competenceOf(reference);
  return reference.getUTCDate() >= 28 ? addCompetence(ref, -1) : addCompetence(ref, -2);
}
