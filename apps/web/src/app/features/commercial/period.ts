import { CompetenceRangeValue } from '../../shared/ui/page-header';

/** Competence range (YYYY-MM … YYYY-MM) → inclusive ISO date period expected by commercial-service. Calendar only, no business math. */
export function competencePeriod(r: CompetenceRangeValue): { from: string; to: string } {
  const [y, m] = r.to.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${r.from}-01`, to: `${r.to}-${String(lastDay).padStart(2, '0')}` };
}
