import { formatDecimal, formatEnergy, formatMoney, formatMoneyCompact, formatNumberCompact, formatPercent } from './format';

interface TooltipParam {
  marker?: string;
  seriesName?: string;
  value?: unknown;
  axisValueLabel?: string;
  name?: string;
}

const num = (v: unknown): string | null => (v === null || v === undefined || v === '' ? null : String(Array.isArray(v) ? v[v.length - 1] : v));

export const axisMoney = (v: number): string => formatMoneyCompact(String(v));
export const axisNumber = (v: number): string => formatNumberCompact(String(v));
export const axisPercent = (v: number): string => formatPercent(String(v), { decimals: 0 });

export const valueMoney = (v: unknown): string => formatMoney(num(v));
export const valueEnergy = (v: unknown): string => formatEnergy(num(v));
export const valuePercent = (v: unknown): string => formatPercent(num(v));
export const valueInteger = (v: unknown): string => formatDecimal(num(v), 0);

/** Axis tooltip that formats each series with its own formatter. */
export function axisTooltip(formatters: Record<string, (v: unknown) => string>, fallback: (v: unknown) => string = valueInteger) {
  return (params: TooltipParam | TooltipParam[]): string => {
    const list = Array.isArray(params) ? params : [params];
    const head = list[0]?.axisValueLabel ?? list[0]?.name ?? '';
    const rows = list
      .map((p) => {
        const f = formatters[p.seriesName ?? ''] ?? fallback;
        return `<div style="display:flex;justify-content:space-between;gap:16px"><span>${p.marker ?? ''}${p.seriesName ?? ''}</span><strong style="font-variant-numeric:tabular-nums">${f(p.value)}</strong></div>`;
      })
      .join('');
    return `<div style="font-weight:600;margin-bottom:4px">${head}</div>${rows}`;
  };
}
