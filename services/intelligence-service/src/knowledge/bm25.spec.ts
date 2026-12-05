import { describe, expect, it } from '@jest/globals';
import { Bm25Index, stem, tokenize } from './bm25.js';
import { chunkMarkdown } from './chunker.js';

describe('BM25 retrieval', () => {
  const docs = [
    { id: '1', text: 'Health score: média ponderada de pagamentos em dia, NPS, chamados e engajamento.', meta: 'health' },
    { id: '2', text: 'Churn risk soma pesos de fatores como faturas vencidas e contrato vencendo.', meta: 'churn' },
    { id: '3', text: 'O PLD é o preço de liquidação das diferenças por submercado, simulado.', meta: 'pld' },
  ];
  const index = new Bm25Index(docs);

  it('ranks the most relevant chunk first, accent-insensitive', () => {
    expect(index.search('Como é calculado o health score?')[0].doc.meta).toBe('health');
    expect(index.search('o que é PLD')[0].doc.meta).toBe('pld');
    expect(index.search('risco de churn e faturas vencidas')[0].doc.meta).toBe('churn');
  });

  it('returns nothing for unrelated queries', () => {
    expect(index.search('receita de bolo de cenoura')).toEqual([]);
  });

  it('tokenizes with stopwords and light stemming', () => {
    expect(tokenize('Como é calculado o cálculo?')).toEqual([stem('calculado'), stem('calculo')]);
    expect(stem('faturas')).toBe(stem('fatura'));
  });
});

describe('chunkMarkdown', () => {
  it('splits by headings and ignores headings inside code fences', () => {
    const chunks = chunkMarkdown('doc.md', '# A\ntexto a\n```\n# not a heading\n```\n## B\ntexto b');
    expect(chunks.map((c) => c.heading)).toEqual(['A', 'B']);
    expect(chunks[0].text).toContain('# not a heading');
  });
});
