import { dec } from '../common/decimal.js';

export interface LeadScoringInput {
  estimatedMonthlyMwh?: string | null;
  currentDistributorBillBrl?: string | null;
  source?: string | null;
  segment?: string | null;
  cnpj?: string | null;
  email?: string | null;
  phone?: string | null;
}

export interface LeadScore {
  score: number;
  breakdown: { volume: number; bill: number; source: number; segment: number; completeness: number };
}

const SOURCE_POINTS: Record<string, number> = { INDICACAO: 15, PARCEIRO: 12, INBOUND: 10, EVENTO: 8, OUTBOUND: 5 };
const SEGMENT_POINTS: Record<string, number> = { INDUSTRIA: 15, AGRO: 12, SERVICOS: 10, SAUDE: 10, VAREJO: 8 };

function tier(value: string | null | undefined, tiers: [number, number][], fallback: number): number {
  if (!value) return 0;
  const v = dec(value);
  for (const [min, pts] of tiers) if (v.gte(min)) return pts;
  return fallback;
}

/** Deterministic 0-100 lead score (see docs/METRICS.md#lead-score). */
export function scoreLead(l: LeadScoringInput): LeadScore {
  const volume = tier(l.estimatedMonthlyMwh, [[2000, 35], [1000, 28], [500, 20], [200, 12]], 5);
  const bill = tier(l.currentDistributorBillBrl, [[500000, 20], [100000, 14], [30000, 8]], 3);
  const source = l.source ? (SOURCE_POINTS[l.source] ?? 5) : 0;
  const segment = l.segment ? (SEGMENT_POINTS[l.segment] ?? 5) : 0;
  const completeness = (l.cnpj ? 5 : 0) + (l.email ? 5 : 0) + (l.phone ? 5 : 0);
  return { score: volume + bill + source + segment + completeness, breakdown: { volume, bill, source, segment, completeness } };
}
