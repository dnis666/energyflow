import { normalize } from '../common/text.js';
import type { Intent } from './answer.js';

type Rule = [RegExp, number];

/**
 * Keyword/regex scoring over accent-folded pt-BR text. Each intent needs at least one "anchor"
 * rule to fire; supporting rules only add weight. Order of evaluation is irrelevant; ties are
 * broken by PRIORITY.
 */
interface IntentRules {
  anchors: Rule[];
  support?: Rule[];
  veto?: RegExp[];
}

const RULES: Partial<Record<Intent, IntentRules>> = {
  KNOWLEDGE: {
    anchors: [
      [/\bcomo (e|eh|sao|esta|foi|fica) (calculad|definid|computad|medid|apurad)/, 6],
      [/\bcomo (se )?(calcula|define|mede|apura|funciona)/, 6],
      [/\b(qual|quais) (e |sao )?(a |as )?(formula|regra|metodologia|criterio)/, 6],
      [/\bo que (e|significa|quer dizer)\b/, 5],
      [/\b(formula|metodologia|definicao) d[aeo]/, 5],
      [/\bexplique (o conceito|a regra|como funciona)/, 5],
      [/\bpor que (o sistema|a plataforma) (usa|considera)/, 4],
    ],
  },
  EXECUTIVE_SUMMARY: {
    anchors: [[/\b(resumo|sumario|panorama|visao geral|briefing|destaques|overview)\b/, 5]],
    support: [[/\b(executiv|do dia|de hoje|diario|da semana|geral)/, 2]],
  },
  REVENUE_FORECAST: {
    anchors: [
      [/\b(previsao|projecao|projetad|forecast|estimativa|tendencia)\b/, 4],
      [/\b(proximos? (mes|meses|trimestre)|vai (ser|fechar|cair|subir)|deve fechar)\b/, 4],
    ],
    support: [[/\b(receita|faturamento|caixa)\b/, 2]],
    veto: [/\b(previsao do tempo|tempo (para|amanha|hoje)|clima|chuva|temperatura|meteorolog)/],
  },
  REVENUE_VARIANCE: {
    anchors: [[/\b(receita|faturamento|faturad[ao])\b/, 4]],
    support: [
      [/\b(caiu|cair|caindo|queda|diminu|reduz|reducao|baixou|recuou|recuo|encolheu|piorou|despencou)/, 3],
      [/\b(por que|porque|por qual motivo|motivo|explica|causa|razao|o que aconteceu)/, 2],
      [/\b(variacao|comparad|versus|vs|mes anterior|mes passado|este mes|esse mes)/, 1],
    ],
    veto: [/\b(previsao|projecao|forecast|proximo mes|proximos meses)\b/],
  },
  FINANCIAL_RISK: {
    anchors: [
      [/\brisco (financeiro|de credito|de inadimplencia|de calote)/, 6],
      [/\b(inadimplen|calote|mau pagador|maus pagadores)/, 4],
      [/\bexposicao (de credito|financeira|a credito)/, 5],
      [/\blimite de credito\b/, 4],
      [/\b(maior|mais) risco\b/, 3],
      [/\bcredito\b/, 2],
    ],
    support: [[/\bclientes?\b/, 1], [/\b(maior|maiores|mais|pior|piores)\b/, 1], [/\b(devem|devendo|divida|saldo devedor)/, 2]],
    veto: [/\b(churn|cancelar|cancelamento|deixar de ser cliente|renovacao)\b/],
  },
  INVOICES_ATTENTION: {
    anchors: [[/\b(fatura|faturas|boleto|boletos|cobranca|cobrancas|titulos? (a receber|em aberto))\b/, 3]],
    support: [
      [/\b(atencao|urgente|urgencia|imediat|prioridade|critica)/, 3],
      [/\b(vencid|atrasad|em atraso|a vencer|vencendo|vencem|cobrar|pendente|em aberto|inadimpl)/, 3],
    ],
  },
  CONTRACT_PROFITABILITY: {
    anchors: [
      [/\b(rentabilidade|rentaveis|rentavel|lucrativ|margem|margens|spread|lucro)\b/, 5],
      [/\b(prejuizo|deficitari|dao prejuizo)/, 5],
    ],
    support: [[/\bcontratos?\b/, 2], [/\b(menor|menores|pior|piores|baixa)\b/, 1]],
  },
  VOLUME_OVERRUN: {
    anchors: [
      [/\b(exceder|excede|excedem|excedendo|excedente|ultrapass|estoura|estourar|extrapol|sobreconsumo|acima do (volume|contratado|limite))/, 4],
      [/\b(passar|passarao|vao passar) do (volume|contratado|limite)/, 4],
      [/\bfora da (faixa|banda) de flexibilidade\b/, 5],
    ],
    support: [[/\b(volume|contratad|consumo|flexibilidade|mwh|energia)\b/, 2]],
  },
  CONSUMPTION_ANOMALIES: {
    anchors: [[/\b(anomal|atipic|fora do padrao|incomum|outlier|discrepan|suspeit|estranh)/, 4], [/\bpico(s)? de consumo\b/, 4]],
    support: [[/\b(consumo|medicao|medicoes|unidade consumidora|mwh)\b/, 2]],
  },
  PIPELINE_PRIORITIZATION: {
    anchors: [[/\b(oportunidade|oportunidades|pipeline|funil|leads?|negociacoes|propostas?|deals?)\b/, 3]],
    support: [
      [/\b(prioriz|priorid|focar|foco|melhores|mais quentes|atacar|fechar primeiro|chance|probabilidade|pontuacao|score)/, 3],
      [/\b(vendas|vendedor|comercial|equipe)\b/, 1],
    ],
  },
  CHURN_RISK: {
    anchors: [
      [/\b(churn|evasao|retencao|cancelamento|cancelar|nao renovar|deixar de ser cliente|perder (o |esse |este )?cliente|perder clientes)/, 5],
      [/\b(risco de (saida|perda|cancelamento|churn))/, 6],
      [/\b(clientes?) .{0,30}(sair|deixar|abandonar|migrar)/, 4],
      [/\b(renovacao|renovar)\b/, 3],
    ],
    support: [[/\b(health score|saude|nps|insatisf)/, 2]],
  },
};

const PRIORITY: Intent[] = [
  'KNOWLEDGE',
  'EXECUTIVE_SUMMARY',
  'REVENUE_FORECAST',
  'REVENUE_VARIANCE',
  'CHURN_RISK',
  'FINANCIAL_RISK',
  'INVOICES_ATTENTION',
  'CONTRACT_PROFITABILITY',
  'VOLUME_OVERRUN',
  'CONSUMPTION_ANOMALIES',
  'PIPELINE_PRIORITIZATION',
];

export const MIN_SCORE = 4;

export interface Classification {
  intent: Intent;
  confidence: number;
  scores: Partial<Record<Intent, number>>;
}

export function classifyIntent(question: string): Classification {
  const q = normalize(question);
  const scores: Partial<Record<Intent, number>> = {};
  for (const intent of PRIORITY) {
    const rules = RULES[intent]!;
    if (rules.veto?.some((v) => v.test(q))) continue;
    const anchor = rules.anchors.reduce((best, [re, w]) => (re.test(q) ? Math.max(best, w) : best), 0);
    if (!anchor) continue;
    const support = (rules.support ?? []).reduce((sum, [re, w]) => (re.test(q) ? sum + w : sum), 0);
    scores[intent] = anchor + support;
  }
  let best: Intent | undefined;
  let bestScore = 0;
  for (const intent of PRIORITY) {
    const s = scores[intent] ?? 0;
    if (s > bestScore) {
      best = intent;
      bestScore = s;
    }
  }
  if (!best || bestScore < MIN_SCORE) return { intent: 'OUT_OF_SCOPE', confidence: 0.3, scores };
  const runnerUp = Math.max(0, ...Object.entries(scores).filter(([k]) => k !== best).map(([, v]) => v ?? 0));
  const margin = (bestScore - runnerUp) / bestScore;
  const confidence = Math.round(Math.min(0.95, 0.55 + bestScore / 40 + margin * 0.2) * 100) / 100;
  return { intent: best, confidence, scores };
}
