export const INVOICE_STATUSES = [
  { value: '', label: 'Todos os status' },
  { value: 'OPEN', label: 'Em aberto' },
  { value: 'PARTIALLY_PAID', label: 'Parcialmente paga' },
  { value: 'OVERDUE', label: 'Vencida' },
  { value: 'PAID', label: 'Paga' },
  { value: 'RENEGOTIATED', label: 'Renegociada' },
  { value: 'CANCELLED', label: 'Cancelada' },
];

export const INVOICE_KIND_LABEL: Record<string, string> = { ENERGY: 'Energia', LATE_FEE: 'Encargos de atraso', INSTALLMENT: 'Parcela' };
export const METHOD_LABEL: Record<string, string> = { PIX: 'PIX', BOLETO: 'Boleto', TED: 'TED' };
export const RECON_RESULT_LABEL: Record<string, string> = {
  MATCHED: 'Conciliado',
  MISSING_IN_LEDGER: 'Ausente no razão',
  MISSING_AT_PROVIDER: 'Ausente no extrato',
  AMOUNT_MISMATCH: 'Valor divergente',
};

/** Normalizes a pt-BR typed decimal ("1.234,56" or "1234.56") to the API string form ("1234.56"). */
export function toApiDecimal(input: string): string {
  const t = input.trim();
  if (t.includes(',')) return t.replace(/\./g, '').replace(',', '.');
  return t;
}
