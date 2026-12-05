const DAY = 86_400_000;

export const isoDate = (d: Date): string => d.toISOString().slice(0, 10);
export const parseDate = (s: string): Date => new Date(`${s.slice(0, 10)}T00:00:00.000Z`);
export const addDays = (d: Date, n: number): Date => new Date(d.getTime() + n * DAY);
export const daysBetween = (a: Date, b: Date): number => (b.getTime() - a.getTime()) / DAY;
export const competenceOf = (d: Date): string => d.toISOString().slice(0, 7);
export const startOfMonth = (d: Date): Date => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
export const addMonths = (d: Date, n: number): Date => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, Math.min(d.getUTCDate(), 28)));
export const endOfMonth = (d: Date): Date => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));

export function addCompetence(comp: string, n: number): string {
  const [y, m] = comp.split('-').map(Number);
  return competenceOf(new Date(Date.UTC(y, m - 1 + n, 1)));
}

export function competenceRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let c = from; c <= to; c = addCompetence(c, 1)) out.push(c);
  return out;
}

export function monthsDiff(fromComp: string, toComp: string): number {
  const [y1, m1] = fromComp.split('-').map(Number);
  const [y2, m2] = toComp.split('-').map(Number);
  return (y2 - y1) * 12 + (m2 - m1);
}
