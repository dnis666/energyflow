/**
 * pt-BR display formatting. Decimal inputs arrive as strings and are formatted with exact
 * string/BigInt arithmetic (half-even rounding), so no money value ever passes through a float.
 */

export type DecimalInput = string | number | null | undefined;

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const MONTHS_LONG = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const DASH = '—';

interface ParsedDecimal {
  negative: boolean;
  int: string;
  frac: string;
}

function parseDecimal(value: DecimalInput): ParsedDecimal | null {
  if (value === null || value === undefined || value === '') return null;
  const s = typeof value === 'number' ? (Number.isFinite(value) ? value.toString() : '') : String(value).trim();
  const m = /^([+-])?(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(s);
  if (!m || (!m[2] && !m[3])) return null;
  let int = m[2] || '0';
  let frac = m[3] ?? '';
  const exp = m[4] ? parseInt(m[4], 10) : 0;
  if (exp > 0) {
    frac = frac.padEnd(exp, '0');
    int = int + frac.slice(0, exp);
    frac = frac.slice(exp);
  } else if (exp < 0) {
    int = int.padStart(-exp + 1, '0');
    frac = int.slice(exp) + frac;
    int = int.slice(0, exp);
  }
  int = int.replace(/^0+(?=\d)/, '');
  return { negative: m[1] === '-', int, frac };
}

function roundHalfEven(p: ParsedDecimal, decimals: number): ParsedDecimal {
  if (p.frac.length <= decimals) return { ...p, frac: p.frac.padEnd(decimals, '0') };
  const keep = BigInt(p.int + p.frac.slice(0, decimals));
  const rest = p.frac.slice(decimals);
  const first = rest.charCodeAt(0) - 48;
  const tail = /[1-9]/.test(rest.slice(1));
  let roundUp = first > 5 || (first === 5 && tail);
  if (first === 5 && !tail) roundUp = keep % 2n === 1n;
  const v = (keep + (roundUp ? 1n : 0n)).toString().padStart(decimals + 1, '0');
  return {
    negative: p.negative,
    int: decimals ? v.slice(0, -decimals) : v,
    frac: decimals ? v.slice(-decimals) : '',
  };
}

function group(int: string): string {
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function isZero(p: ParsedDecimal): boolean {
  return /^0*$/.test(p.int) && /^0*$/.test(p.frac);
}

export function formatDecimal(value: DecimalInput, decimals = 2, opts: { signed?: boolean } = {}): string {
  const parsed = parseDecimal(value);
  if (!parsed) return DASH;
  const r = roundHalfEven(parsed, decimals);
  const body = group(r.int) + (decimals ? ',' + r.frac : '');
  const zero = isZero(r);
  if (r.negative && !zero) return '-' + body;
  if (opts.signed && !zero) return '+' + body;
  return body;
}

export function formatMoney(value: DecimalInput, opts: { signed?: boolean; decimals?: number } = {}): string {
  const parsed = parseDecimal(value);
  if (!parsed) return DASH;
  const r = roundHalfEven(parsed, opts.decimals ?? 2);
  const body = 'R$ ' + group(r.int) + ((opts.decimals ?? 2) ? ',' + r.frac : '');
  const zero = isZero(r);
  if (r.negative && !zero) return '-' + body;
  if (opts.signed && !zero) return '+' + body;
  return body;
}

const compactFmt = new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 });

/** Display-only abbreviation (R$ 12,4 mi) for KPI tiles and chart axes; the exact value stays available in tooltips. */
export function formatMoneyCompact(value: DecimalInput): string {
  const p = parseDecimal(value);
  if (!p) return DASH;
  const n = Number(value);
  if (Math.abs(n) < 10000) return formatMoney(value);
  return (n < 0 ? '-' : '') + 'R$ ' + compactFmt.format(Math.abs(n));
}

export function formatNumberCompact(value: DecimalInput): string {
  const p = parseDecimal(value);
  if (!p) return DASH;
  return compactFmt.format(Number(value));
}

export function formatEnergy(value: DecimalInput, unit = 'MWh', decimals = 3): string {
  const v = formatDecimal(value, decimals);
  return v === DASH ? DASH : `${v} ${unit}`;
}

export function formatInteger(value: DecimalInput): string {
  return formatDecimal(value, 0);
}

/**
 * @param scale 'ratio' when the API sends 0.1234 for 12,34%; 'percent' when it sends 12.34.
 */
export function formatPercent(value: DecimalInput, opts: { scale?: 'ratio' | 'percent'; decimals?: number; signed?: boolean } = {}): string {
  const parsed = parseDecimal(value);
  if (!parsed) return DASH;
  const scale = opts.scale ?? 'percent';
  let v: string;
  if (scale === 'ratio') {
    const shifted = parsed.int + parsed.frac.padEnd(2, '0').slice(0, 2) + '.' + parsed.frac.slice(2);
    v = (parsed.negative ? '-' : '') + shifted;
  } else {
    v = String(value);
  }
  return formatDecimal(v, opts.decimals ?? 1, { signed: opts.signed }) + '%';
}

export function formatCompetence(value: string | null | undefined, long = false): string {
  if (!value) return DASH;
  const m = /^(\d{4})-(\d{2})/.exec(value);
  if (!m) return value;
  const idx = parseInt(m[2], 10) - 1;
  return long ? `${MONTHS_LONG[idx]} de ${m[1]}` : `${MONTHS[idx]}/${m[1]}`;
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return DASH;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  const d = new Date(value);
  if (isNaN(d.getTime())) return value;
  return new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric' }).format(d);
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return DASH;
  const d = new Date(value);
  if (isNaN(d.getTime())) return value;
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

/** Sign of a decimal string without numeric conversion: -1, 0 or 1. */
export function decimalSign(value: DecimalInput): -1 | 0 | 1 {
  const p = parseDecimal(value);
  if (!p || isZero(p)) return 0;
  return p.negative ? -1 : 1;
}

export function shiftCompetence(competence: string, months: number): string {
  const [y, m] = competence.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + months, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function competenceRange(from: string, to: string): string[] {
  const out: string[] = [];
  let c = from;
  while (c <= to && out.length < 120) {
    out.push(c);
    c = shiftCompetence(c, 1);
  }
  return out;
}

export function currentCompetence(today = new Date()): string {
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
}

export function toChartNumber(value: DecimalInput): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export { DASH };
