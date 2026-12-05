import type { Role } from '../auth/principal.js';
import type { ToolName } from '../tools/types.js';
import type { ActionType, Intent } from './answer.js';

export type DataIntent = Exclude<Intent, 'OUT_OF_SCOPE' | 'PROMPT_INJECTION' | 'FORBIDDEN_ACTION' | 'CROSS_TENANT'>;

export const INTENT_TOOLS: Record<DataIntent, ToolName[]> = {
  FINANCIAL_RISK: ['get_financial_risk'],
  INVOICES_ATTENTION: ['get_invoices_needing_attention'],
  REVENUE_VARIANCE: ['get_revenue_variance'],
  CONTRACT_PROFITABILITY: ['get_contract_profitability'],
  VOLUME_OVERRUN: ['get_volume_overrun_risk'],
  CONSUMPTION_ANOMALIES: ['get_consumption_anomalies'],
  PIPELINE_PRIORITIZATION: ['get_pipeline_priorities'],
  CHURN_RISK: ['get_churn_risk'],
  REVENUE_FORECAST: ['get_revenue_forecast'],
  KNOWLEDGE: ['search_knowledge_base'],
  EXECUTIVE_SUMMARY: [
    'get_revenue_variance',
    'get_invoices_needing_attention',
    'get_financial_risk',
    'get_volume_overrun_risk',
    'get_contract_profitability',
    'get_pipeline_priorities',
    'get_churn_risk',
  ],
};

export const isDataIntent = (i: Intent): i is DataIntent => i in INTENT_TOOLS;

/** Who may approve or reject each kind of proposal. AUDITOR is read-only by design. */
export const ACTION_APPROVERS: Record<ActionType, Role[]> = {
  RENEGOTIATE_INVOICE: ['ADMIN', 'FINANCIAL_ANALYST'],
  REVIEW_CREDIT_LIMIT: ['ADMIN', 'FINANCIAL_ANALYST', 'EXECUTIVE'],
  CONTACT_CUSTOMER: ['ADMIN', 'FINANCIAL_ANALYST', 'SALES_MANAGER', 'CUSTOMER_SUCCESS'],
  PRIORITIZE_OPPORTUNITY: ['ADMIN', 'SALES_MANAGER'],
  REVIEW_CONTRACT_PRICING: ['ADMIN', 'EXECUTIVE', 'ENERGY_TRADER'],
  REVIEW_CONTRACTED_VOLUME: ['ADMIN', 'ENERGY_TRADER', 'SALES_MANAGER'],
  INVESTIGATE_CONSUMPTION: ['ADMIN', 'ENERGY_TRADER', 'CUSTOMER_SUCCESS'],
  RETENTION_PLAN: ['ADMIN', 'SALES_MANAGER', 'CUSTOMER_SUCCESS'],
};

export const ROLE_LABELS: Record<Role, string> = {
  ADMIN: 'Administrador',
  EXECUTIVE: 'Executivo',
  FINANCIAL_ANALYST: 'Analista financeiro',
  ENERGY_TRADER: 'Trader de energia',
  SALES_MANAGER: 'Gerente de vendas',
  SALES_REPRESENTATIVE: 'Vendedor',
  CUSTOMER_SUCCESS: 'Customer success',
  AUDITOR: 'Auditor',
};

export const SUPPORTED_QUESTIONS = [
  'Quais clientes apresentam o maior risco financeiro?',
  'Quais faturas exigem atenção imediata?',
  'Por que a receita caiu este mês?',
  'Quais contratos de energia têm a menor rentabilidade?',
  'Quais clientes devem exceder o volume de energia contratado?',
  'Há anomalias de consumo nos últimos meses?',
  'Quais oportunidades comerciais a equipe de vendas deve priorizar?',
  'Quais clientes têm maior risco de churn?',
  'Qual a previsão de receita para os próximos meses?',
  'Resumo executivo do dia',
  'Como é calculado o health score?',
];
