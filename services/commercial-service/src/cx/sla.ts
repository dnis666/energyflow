export type SlaStatus = 'MET' | 'BREACHED' | 'AT_RISK' | 'ON_TRACK';
export const AT_RISK_REMAINING_FRACTION = 0.25;
export const SLA_HOURS_BY_PRIORITY: Record<string, number> = { LOW: 72, MEDIUM: 48, HIGH: 24, CRITICAL: 8 };

export interface SlaTicket {
  openedAt: Date;
  resolvedAt: Date | null;
  slaHours: number;
}

export const slaDueAt = (t: SlaTicket): Date => new Date(t.openedAt.getTime() + t.slaHours * 3_600_000);

/** Resolved → MET/BREACHED; open → BREACHED once past due, AT_RISK when < 25% of the SLA window remains. */
export function slaStatus(t: SlaTicket, now: Date): SlaStatus {
  const due = slaDueAt(t);
  if (t.resolvedAt) return t.resolvedAt <= due ? 'MET' : 'BREACHED';
  if (now > due) return 'BREACHED';
  const remaining = due.getTime() - now.getTime();
  return remaining < t.slaHours * 3_600_000 * AT_RISK_REMAINING_FRACTION ? 'AT_RISK' : 'ON_TRACK';
}
