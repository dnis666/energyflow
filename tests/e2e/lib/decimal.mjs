/**
 * Exact decimal-string arithmetic on BigInt (no floating point), enough for asserting money/energy math.
 * A value is { n: BigInt, s: scale } meaning n / 10^s.
 */
const parse = (v) => {
  const str = String(v).trim();
  if (!/^-?\d+(\.\d+)?$/.test(str)) throw new Error(`not a decimal string: ${JSON.stringify(v)}`);
  const neg = str.startsWith('-');
  const [i, f = ''] = str.replace('-', '').split('.');
  const n = BigInt(i + f) * (neg ? -1n : 1n);
  return { n, s: f.length };
};

const align = (a, b) => {
  const s = Math.max(a.s, b.s);
  return [a.n * 10n ** BigInt(s - a.s), b.n * 10n ** BigInt(s - b.s), s];
};

const fmt = ({ n, s }) => {
  const neg = n < 0n;
  let digits = (neg ? -n : n).toString().padStart(s + 1, '0');
  const out = s ? `${digits.slice(0, -s)}.${digits.slice(-s)}` : digits;
  return (neg && /[1-9]/.test(out) ? '-' : '') + out;
};

/** Round HALF_EVEN to `scale` decimals. */
const round = ({ n, s }, scale) => {
  if (s <= scale) return { n: n * 10n ** BigInt(scale - s), s: scale };
  const div = 10n ** BigInt(s - scale);
  const neg = n < 0n;
  const abs = neg ? -n : n;
  let q = abs / div;
  const r = abs % div;
  const twice = r * 2n;
  if (twice > div || (twice === div && q % 2n === 1n)) q += 1n;
  return { n: neg ? -q : q, s: scale };
};

export const D = {
  add: (a, b, scale) => {
    const [x, y, s] = align(parse(a), parse(b));
    return fmt(round({ n: x + y, s }, scale ?? s));
  },
  sub: (a, b, scale) => {
    const [x, y, s] = align(parse(a), parse(b));
    return fmt(round({ n: x - y, s }, scale ?? s));
  },
  mul: (a, b, scale) => {
    const x = parse(a);
    const y = parse(b);
    const r = { n: x.n * y.n, s: x.s + y.s };
    return fmt(scale === undefined ? r : round(r, scale));
  },
  /** a / b rounded HALF_EVEN to `scale`. */
  div: (a, b, scale) => {
    const x = parse(a);
    const y = parse(b);
    if (y.n === 0n) throw new Error('division by zero');
    // a/b = (x.n * 10^y.s) / (y.n * 10^x.s); keep two guard digits then round once
    const num = x.n * 10n ** BigInt(y.s + scale + 2);
    const den = y.n * 10n ** BigInt(x.s);
    let q = num / den;
    const exact = num % den === 0n;
    // fold the remainder into the guard digits so HALF_EVEN sees a non-exact half as "above half"
    if (!exact) q = q * 10n + (num < 0n !== den < 0n ? -1n : 1n);
    return fmt(round({ n: q, s: scale + 2 + (exact ? 0 : 1) }, scale));
  },
  cmp: (a, b) => {
    const [x, y] = align(parse(a), parse(b));
    return x === y ? 0 : x < y ? -1 : 1;
  },
  eq: (a, b) => D.cmp(a, b) === 0,
  min: (a, b) => (D.cmp(a, b) <= 0 ? a : b),
  max: (a, b) => (D.cmp(a, b) >= 0 ? a : b),
  clamp: (v, lo, hi) => D.min(D.max(v, lo), hi),
  scale: (a, scale) => fmt(round(parse(a), scale)),
};
