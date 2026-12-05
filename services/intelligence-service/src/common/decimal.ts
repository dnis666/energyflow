import { Decimal } from 'decimal.js';

export { Decimal };
export type DecimalLike = Decimal | string | number | { toString(): string };

export const dec = (v: DecimalLike | null | undefined): Decimal => new Decimal(v == null ? 0 : v.toString());
export const ZERO = new Decimal(0);

export const money = (v: DecimalLike | null | undefined): string => dec(v).toFixed(2, Decimal.ROUND_HALF_EVEN);
export const energy = (v: DecimalLike | null | undefined): string => dec(v).toFixed(3, Decimal.ROUND_HALF_EVEN);
export const moneyOrNull = (v: DecimalLike | null | undefined): string | null => (v == null ? null : money(v));
export const energyOrNull = (v: DecimalLike | null | undefined): string | null => (v == null ? null : energy(v));
export const ratio = (v: Decimal | null, places = 4): string | null => (v == null ? null : v.toFixed(places, Decimal.ROUND_HALF_EVEN));
export const sum = (values: DecimalLike[]): Decimal => values.reduce<Decimal>((acc, v) => acc.plus(dec(v)), ZERO);

export const MONEY_PATTERN = /^\d{1,14}(\.\d{1,2})?$/;
export const ENERGY_PATTERN = /^\d{1,11}(\.\d{1,3})?$/;

/** Tolerant reader: accepts JSON string or number decimals, returns null for absent/invalid values. */
export function decOrNull(v: unknown): Decimal | null {
  if (v == null || v === '') return null;
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  try {
    return new Decimal(v);
  } catch {
    return null;
  }
}

/** pt-BR currency for narrative text, e.g. "R$ 1.234.567,89". */
export function brl(v: DecimalLike | null | undefined): string {
  const [int, frac] = dec(v).toFixed(2, Decimal.ROUND_HALF_EVEN).split('.');
  const neg = int.startsWith('-');
  const digits = neg ? int.slice(1) : int;
  return `${neg ? '-' : ''}R$ ${digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${frac}`;
}

export function num(v: DecimalLike | null | undefined, places = 1): string {
  const [int, frac] = dec(v).toFixed(places, Decimal.ROUND_HALF_EVEN).split('.');
  const neg = int.startsWith('-');
  const digits = neg ? int.slice(1) : int;
  return `${neg ? '-' : ''}${digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}${frac ? `,${frac}` : ''}`;
}

export function pct(v: DecimalLike | null | undefined, places = 1): string {
  return `${num(v, places)}%`;
}
