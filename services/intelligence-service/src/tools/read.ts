import { type Decimal, decOrNull } from '../common/decimal.js';

type Rec = Record<string, unknown>;

/** Tolerant field readers: upstream DTOs differ slightly in naming (amount vs amountBrl...). */
export function pickRaw(r: Rec, keys: string[]): unknown {
  for (const k of keys) {
    if (k.includes('.')) {
      const v = k.split('.').reduce<unknown>((acc, part) => (acc && typeof acc === 'object' ? (acc as Rec)[part] : undefined), r);
      if (v !== undefined && v !== null) return v;
    } else if (r[k] !== undefined && r[k] !== null) return r[k];
  }
  return undefined;
}

export const str = (r: Rec, keys: string[]): string | undefined => {
  const v = pickRaw(r, keys);
  return v == null ? undefined : String(v);
};

export const decimal = (r: Rec, keys: string[]): Decimal | null => decOrNull(pickRaw(r, keys));

export const int = (r: Rec, keys: string[]): number | null => {
  const v = pickRaw(r, keys);
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

export function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(`${toIso.slice(0, 10)}T00:00:00Z`) - Date.parse(`${fromIso.slice(0, 10)}T00:00:00Z`)) / 86_400_000);
}

export function shiftCompetence(competence: string, months: number): string {
  const [y, m] = competence.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + months, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

const MONTH_NAMES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export function competenceLabel(c: string): string {
  const [y, m] = c.split('-').map(Number);
  return `${MONTH_NAMES[m - 1]}/${y}`;
}
