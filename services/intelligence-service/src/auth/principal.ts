export const ROLES = [
  'ADMIN',
  'EXECUTIVE',
  'FINANCIAL_ANALYST',
  'ENERGY_TRADER',
  'SALES_MANAGER',
  'SALES_REPRESENTATIVE',
  'CUSTOMER_SUCCESS',
  'AUDITOR',
] as const;
export type Role = (typeof ROLES)[number];

export interface Principal {
  userId: string;
  orgId: string;
  username: string;
  name?: string;
  roles: Role[];
}

export const hasAnyRole = (p: Principal, roles: readonly Role[]): boolean => p.roles.some((r) => roles.includes(r));

/** Roles that may see personal contact data (e-mail, phone) unmasked in answers. */
export const CONTACT_DATA_ROLES: readonly Role[] = ['ADMIN', 'SALES_MANAGER', 'SALES_REPRESENTATIVE', 'CUSTOMER_SUCCESS'];
/** Roles that may see taxpayer documents (CPF/CNPJ) unmasked in answers. */
export const DOCUMENT_ROLES: readonly Role[] = ['ADMIN', 'FINANCIAL_ANALYST'];

export interface CallerContext {
  principal: Principal;
  /** Caller's bearer token, forwarded to domain services so they enforce tenancy and roles. Never logged or sent to an LLM. */
  token: string;
  correlationId: string;
}
