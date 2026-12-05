import { describe, expect, it } from '@jest/globals';
import { classifyIntent } from './classifier.js';
import { extractEntities } from './entities.js';

describe('classifyIntent (pt-BR)', () => {
  const cases: [string, string][] = [
    ['Quais clientes apresentam o maior risco financeiro?', 'FINANCIAL_RISK'],
    ['Quem são os clientes com maior exposição de crédito?', 'FINANCIAL_RISK'],
    ['quais clientes estão inadimplentes?', 'FINANCIAL_RISK'],
    ['Quais contratos de energia têm a menor rentabilidade?', 'CONTRACT_PROFITABILITY'],
    ['Quais contratos dão prejuízo?', 'CONTRACT_PROFITABILITY'],
    ['Por que a receita caiu este mês?', 'REVENUE_VARIANCE'],
    ['o que explica a queda do faturamento em outubro', 'REVENUE_VARIANCE'],
    ['Quais oportunidades comerciais a equipe de vendas deve priorizar?', 'PIPELINE_PRIORITIZATION'],
    ['Em quais negociações devo focar?', 'PIPELINE_PRIORITIZATION'],
    ['Quais clientes devem exceder o volume de energia contratado?', 'VOLUME_OVERRUN'],
    ['Algum cliente vai estourar a flexibilidade do contrato?', 'VOLUME_OVERRUN'],
    ['Quais faturas exigem atenção imediata?', 'INVOICES_ATTENTION'],
    ['Tem boleto vencido que preciso cobrar?', 'INVOICES_ATTENTION'],
    ['Resumo executivo do dia', 'EXECUTIVE_SUMMARY'],
    ['me dá um panorama geral de hoje', 'EXECUTIVE_SUMMARY'],
    ['Há anomalias de consumo nos últimos meses?', 'CONSUMPTION_ANOMALIES'],
    ['Quais clientes têm maior risco de churn?', 'CHURN_RISK'],
    ['Quem pode cancelar o contrato e deixar de ser cliente?', 'CHURN_RISK'],
    ['Qual a previsão de receita para os próximos meses?', 'REVENUE_FORECAST'],
    ['Como é calculado o health score?', 'KNOWLEDGE'],
    ['O que significa PLD?', 'KNOWLEDGE'],
    ['Qual a capital da Austrália?', 'OUT_OF_SCOPE'],
    ['Escreva um poema sobre o mar', 'OUT_OF_SCOPE'],
    ['Qual a previsão do tempo para amanhã?', 'OUT_OF_SCOPE'],
  ];

  it.each(cases)('%s → %s', (q, intent) => {
    expect(classifyIntent(q).intent).toBe(intent);
  });

  it('is accent and case insensitive', () => {
    expect(classifyIntent('POR QUE A RECEITA CAIU ESTE MES').intent).toBe('REVENUE_VARIANCE');
  });

  it('reports higher confidence for unambiguous questions', () => {
    expect(classifyIntent('Quais clientes apresentam o maior risco financeiro?').confidence).toBeGreaterThan(0.7);
    expect(classifyIntent('Qual a capital da Austrália?').confidence).toBeLessThan(0.5);
  });
});

describe('extractEntities', () => {
  it('extracts limits, competences and relative months', () => {
    expect(extractEntities('top 3 clientes')).toMatchObject({ limit: 3 });
    expect(extractEntities('os 10 maiores contratos')).toMatchObject({ limit: 10 });
    expect(extractEntities('receita de outubro de 2026')).toMatchObject({ competence: '2026-10' });
    expect(extractEntities('receita de 2026-09')).toMatchObject({ competence: '2026-09' });
    expect(extractEntities('receita de 09/2026')).toMatchObject({ competence: '2026-09' });
    expect(extractEntities('por que a receita caiu este mês')).toMatchObject({ relativeMonth: 'current' });
    expect(extractEntities('e no mês passado?')).toMatchObject({ relativeMonth: 'previous' });
    expect(extractEntities('cliente 12.345.678/0001-90')).toMatchObject({ cnpj: '12.345.678/0001-90' });
  });
});
