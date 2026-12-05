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

export const ROLE_LABELS: Record<Role, string> = {
  ADMIN: 'Administrador',
  EXECUTIVE: 'Executivo',
  FINANCIAL_ANALYST: 'Analista financeiro',
  ENERGY_TRADER: 'Trader de energia',
  SALES_MANAGER: 'Gerente de vendas',
  SALES_REPRESENTATIVE: 'Representante de vendas',
  CUSTOMER_SUCCESS: 'Customer Success',
  AUDITOR: 'Auditor',
};

/**
 * UX-only access matrix used for navigation visibility and route guards.
 * The backend is the authority; a hidden page here never grants or removes access.
 */
export const ACCESS = {
  executive: ['ADMIN', 'EXECUTIVE', 'AUDITOR'],
  energy: ['ADMIN', 'EXECUTIVE', 'FINANCIAL_ANALYST', 'ENERGY_TRADER', 'SALES_MANAGER', 'AUDITOR'],
  energyWrite: ['ADMIN', 'ENERGY_TRADER'],
  energyApprove: ['ADMIN', 'EXECUTIVE', 'ENERGY_TRADER'],
  financial: ['ADMIN', 'EXECUTIVE', 'FINANCIAL_ANALYST', 'AUDITOR'],
  financialWrite: ['ADMIN', 'FINANCIAL_ANALYST'],
  // Commercial keys mirror services/commercial-service/src/auth/permissions.ts (Perm).
  crm: ['ADMIN', 'EXECUTIVE', 'SALES_MANAGER', 'SALES_REPRESENTATIVE', 'CUSTOMER_SUCCESS', 'AUDITOR'],
  pipeline: ['ADMIN', 'EXECUTIVE', 'SALES_MANAGER', 'SALES_REPRESENTATIVE', 'CUSTOMER_SUCCESS', 'AUDITOR'],
  pipelineWrite: ['ADMIN', 'SALES_MANAGER', 'SALES_REPRESENTATIVE'],
  pipelineManage: ['ADMIN', 'SALES_MANAGER'],
  growth: ['ADMIN', 'EXECUTIVE', 'SALES_MANAGER', 'CUSTOMER_SUCCESS', 'AUDITOR'],
  customerExperience: ['ADMIN', 'EXECUTIVE', 'SALES_MANAGER', 'SALES_REPRESENTATIVE', 'CUSTOMER_SUCCESS', 'AUDITOR'],
  cxWrite: ['ADMIN', 'CUSTOMER_SUCCESS'],
  renewalWrite: ['ADMIN', 'SALES_MANAGER', 'CUSTOMER_SUCCESS'],
  assistant: [...ROLES],
  // Intelligence keys mirror services/intelligence-service/src/auth/permissions.ts.
  reports: [...ROLES],
  aiSummary: ['ADMIN', 'EXECUTIVE', 'FINANCIAL_ANALYST', 'SALES_MANAGER', 'AUDITOR'],
  aiDecide: ['ADMIN', 'EXECUTIVE', 'FINANCIAL_ANALYST', 'ENERGY_TRADER', 'SALES_MANAGER', 'CUSTOMER_SUCCESS'],
  aiUsage: ['ADMIN', 'AUDITOR'],
  audit: ['ADMIN', 'AUDITOR'],
  admin: ['ADMIN'],
  adminRead: ['ADMIN', 'EXECUTIVE', 'AUDITOR'],
  adminWrite: ['ADMIN'],
} as const satisfies Record<string, readonly Role[]>;

export type AccessKey = keyof typeof ACCESS;
