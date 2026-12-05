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

/** Sees every lead/opportunity in the org (otherwise restricted to owned records). */
export const seesAllPipeline = (p: Principal): boolean =>
  hasAnyRole(p, ['ADMIN', 'SALES_MANAGER', 'EXECUTIVE', 'AUDITOR', 'CUSTOMER_SUCCESS']);

export const isOwnerScoped = (p: Principal): boolean => !seesAllPipeline(p) && p.roles.includes('SALES_REPRESENTATIVE');

/** Roles that may see unmasked personal contact data (LGPD need-to-know). */
export const PERSONAL_DATA_ROLES: readonly Role[] = ['ADMIN', 'SALES_MANAGER', 'SALES_REPRESENTATIVE', 'CUSTOMER_SUCCESS'];
export const canSeePersonalData = (p: Principal): boolean => hasAnyRole(p, PERSONAL_DATA_ROLES);
