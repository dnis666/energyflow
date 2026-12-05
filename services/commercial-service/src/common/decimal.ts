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
