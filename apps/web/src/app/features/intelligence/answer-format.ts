import {
  formatCompetence,
  formatDate,
  formatDateTime,
  formatDecimal,
  formatEnergy,
  formatMoney,
  formatPercent,
} from '../../core/format/format';
import { statusLabel } from '../../shared/ui/status-badge';

const COLUMN_LABEL: Record<string, string> = {
  customerName: 'Cliente',
  counterpartyName: 'Contraparte',
  cnpj: 'CNPJ',
  riskScore: 'Score de risco',
  exposureBrl: 'Exposição',
  creditLimitBrl: 'Limite de crédito',
  utilizationPct: 'Utilização',
  overdueAmountBrl: 'Vencido',
  overdueInvoices: 'Faturas vencidas',
  maxDaysOverdue: 'Maior atraso (dias)',
  number: 'Fatura',
  competence: 'Competência',
  dueDate: 'Vencimento',
  outstandingBrl: 'Em aberto',
  status: 'Status',
  daysOverdue: 'Dias em atraso',
  driver: 'Fator',
  amountBrl: 'Valor',
  detail: 'Detalhe',
  code: 'Contrato',
  revenueBrl: 'Receita',
  costBrl: 'Custo',
  marginBrl: 'Margem',
  marginPct: 'Margem %',
  contractedMwh: 'Contratado',
  upperLimitMwh: 'Limite superior',
  projectedMwh: 'Projetado',
  projectedPctOfContracted: '% do contratado',
  consumedMwh: 'Consumido',
  zScore: 'Z-score',
  title: 'Oportunidade',
  stage: 'Estágio',
  estimatedValueBrl: 'Valor estimado',
  probabilityPct: 'Probabilidade',
  expectedValueBrl: 'Valor esperado',
  daysInStage: 'Dias no estágio',
  priorityScore: 'Prioridade',
  churnRiskScore: 'Risco de churn',
  level: 'Nível',
  healthScore: 'Health score',
  factors: 'Fatores',
};

const SERIES_LABEL: Record<string, string> = {
  revenueBrl: 'Receita',
  historyRevenueBrl: 'Receita realizada',
  forecastRevenueBrl: 'Projeção (tendência)',
  commercialForecastBrl: 'Projeção comercial',
  scheduledBillingBrl: 'Faturamento agendado',
};

export const INTENT_LABEL: Record<string, string> = {
  FINANCIAL_RISK: 'Risco financeiro',
  INVOICES_ATTENTION: 'Faturas que exigem atenção',
  REVENUE_VARIANCE: 'Variação de receita',
  CONTRACT_PROFITABILITY: 'Rentabilidade de contratos',
  VOLUME_OVERRUN: 'Risco de sobreconsumo',
  CONSUMPTION_ANOMALIES: 'Anomalias de consumo',
  PIPELINE_PRIORITIZATION: 'Priorização do pipeline',
  CHURN_RISK: 'Risco de churn',
  REVENUE_FORECAST: 'Projeção de receita',
  EXECUTIVE_SUMMARY: 'Resumo executivo',
  KNOWLEDGE: 'Base de conhecimento',
  OUT_OF_SCOPE: 'Fora do escopo',
  PROMPT_INJECTION: 'Instrução bloqueada',
  FORBIDDEN_ACTION: 'Ação não permitida',
  CROSS_TENANT: 'Outra organização',
};

export const OUTCOME_LABEL: Record<string, { label: string; tone: 'positive' | 'warning' | 'negative' | 'neutral' }> = {
  ANSWERED: { label: 'Respondida', tone: 'positive' },
  PARTIAL: { label: 'Resposta parcial', tone: 'warning' },
  REFUSED_INJECTION: { label: 'Recusada: instrução suspeita', tone: 'negative' },
  REFUSED_ROLE: { label: 'Recusada: perfil sem acesso', tone: 'negative' },
  REFUSED_ACTION: { label: 'Recusada: ação não permitida', tone: 'negative' },
  REFUSED_CROSS_TENANT: { label: 'Recusada: outra organização', tone: 'negative' },
  OUT_OF_SCOPE: { label: 'Fora do escopo', tone: 'neutral' },
};

export const ACTION_TYPE_LABEL: Record<string, string> = {
  RENEGOTIATE_INVOICE: 'Renegociar fatura',
  CONTACT_CUSTOMER: 'Contatar cliente',
  REVIEW_CREDIT_LIMIT: 'Revisar limite de crédito',
  PRIORITIZE_OPPORTUNITY: 'Priorizar oportunidade',
  REVIEW_CONTRACT_PRICING: 'Revisar preço do contrato',
  REVIEW_CONTRACTED_VOLUME: 'Revisar volume contratado',
  INVESTIGATE_CONSUMPTION: 'Investigar consumo',
  RETENTION_PLAN: 'Plano de retenção',
};

export const SERVICE_LABEL: Record<string, string> = {
  'financial-service': 'Financeiro',
  'energy-trading-service': 'Energia',
  'commercial-service': 'Comercial',
  'intelligence-service': 'Inteligência',
  knowledge: 'Base de conhecimento',
};

export const SECTION_LABEL: Record<string, string> = {
  get_revenue_variance: 'Receita',
  get_invoices_needing_attention: 'Cobrança',
  get_financial_risk: 'Risco de crédito',
  get_volume_overrun_risk: 'Volume contratado',
  get_contract_profitability: 'Rentabilidade',
  get_pipeline_priorities: 'Pipeline comercial',
  get_churn_risk: 'Retenção',
  get_consumption_anomalies: 'Anomalias de consumo',
  get_revenue_forecast: 'Projeção de receita',
};

export function columnLabel(c: string): string {
  if (COLUMN_LABEL[c]) return COLUMN_LABEL[c];
  const t = c.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

export function seriesLabel(s: string): string {
  return SERIES_LABEL[s] ?? columnLabel(s);
}

export function isIdColumn(c: string): boolean {
  return /Id$/.test(c);
}

export function isNumericColumn(c: string): boolean {
  return /(Brl|Mwh|Pct|Score|score|Days|days|Invoices|OfContracted)$|^days|^max/.test(c) || c === 'zScore';
}

export function formatCell(column: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  const s = String(v);
  if (/Brl$/.test(column)) return formatMoney(s);
  if (/Mwh$/.test(column)) return formatEnergy(s);
  if (/(Pct|OfContracted)$/.test(column)) return formatPercent(s);
  if (column === 'competence') return formatCompetence(s);
  if (/Date$/.test(column)) return formatDate(s);
  if (/At$/.test(column)) return formatDateTime(s);
  if (column === 'status' || column === 'stage' || column === 'level') return statusLabel(s);
  if (column === 'zScore') return formatDecimal(s, 2);
  if (/^-?\d+(\.\d+)?$/.test(s) && /(Score|score|Days|days|Invoices)$/.test(column)) return formatDecimal(s, /\./.test(s) ? 1 : 0);
  return s;
}

/** Route to the owning page for a row, derived from id columns the assistant returned. */
export function rowLink(columns: string[], row: unknown[]): string[] | null {
  const val = (name: string) => {
    const i = columns.indexOf(name);
    return i >= 0 && row[i] ? String(row[i]) : null;
  };
  const contract = val('contractId');
  if (contract) return ['/energia/contratos', contract];
  const invoice = val('invoiceId');
  if (invoice) return ['/financeiro/faturas', invoice];
  const customer = val('customerId');
  if (customer) return ['/comercial/crm/clientes', customer];
  if (val('opportunityId')) return ['/comercial/pipeline'];
  return null;
}

/** Minimal, safe rendering of the assistant's text: lines, blank-line gaps and **bold** (no HTML injection). */
export interface TextLine {
  parts: { text: string; bold: boolean }[];
  blank: boolean;
  item: boolean;
}

export function parseAnswerText(text: string): TextLine[] {
  return text.split('\n').map((line) => ({
    blank: !line.trim(),
    item: /^\s*(\d+\.|-)\s/.test(line),
    parts: line
      .split(/(\*\*[^*]+\*\*)/g)
      .filter(Boolean)
      .map((chunk) => (chunk.startsWith('**') && chunk.endsWith('**') ? { text: chunk.slice(2, -2), bold: true } : { text: chunk, bold: false })),
  }));
}
