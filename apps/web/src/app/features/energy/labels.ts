export const CONTRACT_STATUSES = [
  { value: '', label: 'Todos os status' },
  { value: 'DRAFT', label: 'Rascunho' },
  { value: 'PENDING_APPROVAL', label: 'Aguardando aprovação' },
  { value: 'APPROVED', label: 'Aprovado' },
  { value: 'ACTIVE', label: 'Ativo' },
  { value: 'EXPIRED', label: 'Expirado' },
  { value: 'TERMINATED', label: 'Rescindido' },
];

export const CONTRACT_TYPE_LABEL: Record<string, string> = { SALE: 'Venda', PURCHASE: 'Compra' };
export const SUBMARKETS = ['SE', 'S', 'NE', 'N'];
export const SUBMARKET_LABEL: Record<string, string> = { SE: 'Sudeste/CO', S: 'Sul', NE: 'Nordeste', N: 'Norte' };
export const SOURCE_LABEL: Record<string, string> = {
  HIDRAULICA: 'Hidráulica',
  EOLICA: 'Eólica',
  SOLAR: 'Solar',
  BIOMASSA: 'Biomassa',
  PCH: 'PCH',
};
export const REVISION_KIND_LABEL: Record<string, string> = {
  ORIGINAL: 'Condições originais',
  PROPOSAL: 'Proposta (negociação)',
  AMENDMENT: 'Aditivo',
  PRICE_ADJUSTMENT: 'Reajuste anual (IPCA simulado)',
};
export const AUDIT_ACTION_LABEL: Record<string, string> = {
  CREATED: 'Contrato criado',
  CREATE: 'Contrato criado',
  SUBMITTED: 'Enviado para aprovação',
  SUBMIT: 'Enviado para aprovação',
  APPROVED: 'Aprovado',
  APPROVE: 'Aprovado',
  REJECTED: 'Devolvido para revisão',
  REJECT: 'Devolvido para revisão',
  ACTIVATED: 'Ativado',
  ACTIVATE: 'Ativado',
  TERMINATED: 'Rescindido',
  TERMINATE: 'Rescindido',
  RENEWED: 'Renovação criada',
  RENEW: 'Renovação criada',
  EXPIRED: 'Expirado',
  EXPIRE: 'Expirado',
  TERMS_CHANGED: 'Condições alteradas',
  AMENDED: 'Aditivo registrado',
  PRICE_ADJUSTED: 'Reajuste aplicado',
};
