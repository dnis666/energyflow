export const SUBMARKET_LABEL: Record<string, string> = { SE: 'Sudeste/CO', S: 'Sul', NE: 'Nordeste', N: 'Norte' };
export const SUBMARKETS = ['SE', 'S', 'NE', 'N'];

export const SEGMENT_LABEL: Record<string, string> = {
  INDUSTRIA: 'Indústria',
  AGRO: 'Agronegócio',
  VAREJO: 'Varejo',
  SAUDE: 'Saúde',
  SERVICOS: 'Serviços',
  NAO_INFORMADO: 'Não informado',
};
export const SEGMENTS = Object.keys(SEGMENT_LABEL);

export const SIZE_LABEL: Record<string, string> = { MEDIO: 'Médio porte', GRANDE: 'Grande porte', CORPORATIVO: 'Corporativo', NAO_INFORMADO: 'Não informado' };

export const LEAD_SOURCE_LABEL: Record<string, string> = {
  INBOUND: 'Inbound',
  OUTBOUND: 'Outbound',
  INDICACAO: 'Indicação',
  EVENTO: 'Evento',
  PARCEIRO: 'Parceiro',
};
export const LEAD_SOURCES = Object.keys(LEAD_SOURCE_LABEL);

export const LEAD_STATUS_OPTIONS = [
  { value: '', label: 'Todos os status' },
  { value: 'NEW', label: 'Novo' },
  { value: 'QUALIFIED', label: 'Qualificado' },
  { value: 'DISQUALIFIED', label: 'Desqualificado' },
  { value: 'CONVERTED', label: 'Convertido' },
];

export const CUSTOMER_STATUS_OPTIONS = [
  { value: '', label: 'Todos os status' },
  { value: 'PROSPECT', label: 'Prospect' },
  { value: 'ACTIVE', label: 'Ativo' },
  { value: 'CHURNED', label: 'Churn' },
];

export const STAGE_LABEL: Record<string, string> = {
  NEW_LEAD: 'Novo lead',
  QUALIFIED_LEAD: 'Lead qualificado',
  CONTACT_ESTABLISHED: 'Contato estabelecido',
  PROPOSAL: 'Proposta',
  NEGOTIATION: 'Negociação',
  CONTRACT_SIGNED: 'Contrato assinado',
  LOST: 'Perdido',
};

export const TIMELINE_CATEGORY_LABEL: Record<string, string> = { CRM: 'Comercial', FINANCIAL: 'Financeiro', ENERGY: 'Energia', CX: 'Atendimento' };

export const HEALTH_COMPONENT_LABEL: Record<string, string> = {
  payment: 'Pagamentos',
  satisfaction: 'Satisfação (NPS/CSAT)',
  support: 'Suporte e SLA',
  engagement: 'Engajamento',
  consumption: 'Consumo vs. contratado',
};

export const RISK_FACTOR_LABEL: Record<string, string> = {
  OVERDUE_INVOICES: 'Faturas vencidas',
  LATE_PAYMENTS: 'Pagamentos em atraso recorrentes',
  FAILED_PAYMENT: 'Falha de pagamento recente',
  DETRACTOR: 'Último NPS detrator',
  SLA_BREACHES: 'SLAs de suporte violados',
  LOW_ENGAGEMENT: 'Baixo engajamento',
  CONTRACT_EXPIRING: 'Contrato vencendo sem renovação',
  LOW_HEALTH_SCORE: 'Health score baixo',
};

export const TICKET_CATEGORY_LABEL: Record<string, string> = {
  FATURAMENTO: 'Faturamento',
  CONTRATO: 'Contrato',
  MEDICAO: 'Medição',
  CADASTRO: 'Cadastro',
  OUTROS: 'Outros',
};

export const ONBOARDING_STEP_LABEL: Record<string, string> = {
  DOCUMENTACAO: 'Documentação',
  ANALISE_DE_CREDITO: 'Análise de crédito',
  MIGRACAO_ACL: 'Migração para o ACL',
  MODELAGEM_CCEE: 'Modelagem na CCEE',
  ATIVACAO: 'Ativação',
};

export const label = (map: Record<string, string>, v: string | null | undefined): string => (v ? (map[v] ?? v) : '—');
