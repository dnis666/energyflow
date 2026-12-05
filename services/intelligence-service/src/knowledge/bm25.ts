import { normalize } from '../common/text.js';

const STOPWORDS = new Set(
  (
    'a o as os um uma uns umas de da do das dos em na no nas nos por para com sem sob sobre e ou que se como qual quais quando onde ' +
    'e eh sao ser foi esta estao isso esse essa este esta ao aos pelo pela pelos pelas mais menos muito ja nao sim seu sua seus suas ' +
    'the of and or to in on for with is are be by as at it this that from an'
  ).split(' '),
);

/** Light pt-BR/en stemmer: strips frequent inflectional suffixes so "calculado"/"cálculo"/"calcula" collide. */
export function stem(token: string): string {
  if (token.length <= 4) return token;
  for (const suf of ['amentos', 'imentos', 'amento', 'imento', 'acoes', 'icoes', 'acao', 'icao', 'mente', 'ados', 'adas', 'idos', 'idas', 'ado', 'ada', 'ido', 'ida', 'ores', 'ings', 'ing', 'ers', 'ed', 'es', 'os', 'as', 'ar', 'er', 'ir', 'o', 'a', 'e', 's']) {
    if (token.endsWith(suf) && token.length - suf.length >= 4) return token.slice(0, -suf.length);
  }
  return token;
}

export function tokenize(text: string): string[] {
  return normalize(text)
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t))
    .map(stem);
}

export interface Doc<M> {
  id: string;
  text: string;
  meta: M;
}

/** Okapi BM25 over an in-memory corpus (k1=1.2, b=0.75). */
export class Bm25Index<M> {
  private readonly docs: { doc: Doc<M>; tf: Map<string, number>; len: number }[] = [];
  private readonly df = new Map<string, number>();
  private avgLen = 0;

  constructor(
    docs: Doc<M>[],
    private readonly k1 = 1.2,
    private readonly b = 0.75,
  ) {
    for (const doc of docs) {
      const tokens = tokenize(doc.text);
      const tf = new Map<string, number>();
      for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
      for (const t of tf.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1);
      this.docs.push({ doc, tf, len: tokens.length });
    }
    this.avgLen = this.docs.reduce((s, d) => s + d.len, 0) / Math.max(1, this.docs.length);
  }

  get size(): number {
    return this.docs.length;
  }

  search(query: string, k = 3): { doc: Doc<M>; score: number }[] {
    const terms = [...new Set(tokenize(query))];
    const n = this.docs.length;
    const scored = this.docs.map(({ doc, tf, len }) => {
      let score = 0;
      for (const t of terms) {
        const f = tf.get(t);
        if (!f) continue;
        const df = this.df.get(t) ?? 0;
        const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
        score += idf * ((f * (this.k1 + 1)) / (f + this.k1 * (1 - this.b + (this.b * len) / this.avgLen)));
      }
      return { doc, score };
    });
    return scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score).slice(0, k);
  }
}
