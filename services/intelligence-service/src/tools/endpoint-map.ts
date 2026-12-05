/**
 * Single place that maps each tool to the domain-service endpoints it reads.
 * Every call is a GET forwarded with the caller's bearer token, so the owning service applies
 * tenant scoping (org_id from the token) and its own role checks.
 * Paths follow packages/api-contracts/{financial-service,energy-trading-service,commercial-service}.md.
 */
export type ServiceKey = 'financial' | 'trading' | 'commercial';

export interface EndpointSpec {
  id: string;
  service: ServiceKey;
  path: string;
  /** Static query parameters; dynamic ones are added by the tool. */
  query?: Record<string, string>;
  /** Response is a `{items,page,size,total}` page and the tool may walk up to `maxPages`. */
  paged?: boolean;
  maxPages?: number;
}

export const SERVICE_NAMES: Record<ServiceKey, string> = {
  financial: 'financial-service',
  trading: 'energy-trading-service',
  commercial: 'commercial-service',
};

export const ENDPOINTS = {
  // financial-service (READ: FINANCIAL_ANALYST, ADMIN, EXECUTIVE, AUDITOR)
  creditExposure: { id: 'financial.creditExposureTopRisk', service: 'financial', path: '/api/v1/financial/credit-exposure/top-risk', query: { limit: '50' } },
  overdueInvoices: {
    id: 'financial.overdueInvoices',
    service: 'financial',
    path: '/api/v1/financial/invoices',
    query: { status: 'OVERDUE', size: '200', sort: 'dueDate,asc' },
    paged: true,
    maxPages: 5,
  },
  invoicesDueSoon: {
    id: 'financial.invoicesDueSoon',
    service: 'financial',
    path: '/api/v1/financial/invoices',
    query: { size: '200', sort: 'dueDate,asc' },
    paged: true,
    maxPages: 2,
  },
  invoicesByCompetence: {
    id: 'financial.invoicesByCompetence',
    service: 'financial',
    path: '/api/v1/financial/invoices',
    query: { kind: 'ENERGY', size: '200' },
    paged: true,
    maxPages: 10,
  },
  receivablesAging: { id: 'financial.receivablesAging', service: 'financial', path: '/api/v1/financial/receivables/aging' },
  cashFlow: { id: 'financial.cashFlow', service: 'financial', path: '/api/v1/financial/cash-flow' },
  // energy-trading-service (GET: ADMIN, EXECUTIVE, FINANCIAL_ANALYST, ENERGY_TRADER, SALES_MANAGER, AUDITOR)
  tradingDashboard: { id: 'trading.dashboard', service: 'trading', path: '/api/v1/energy/dashboard' },
  overconsumptionRisk: { id: 'trading.overconsumptionRisk', service: 'trading', path: '/api/v1/energy/analytics/overconsumption-risk' },
  consumptionAnomalies: { id: 'trading.anomalies', service: 'trading', path: '/api/v1/energy/analytics/anomalies' },
  // commercial-service (opportunities: PIPELINE_READ; churn-risk: CX_READ; revenue-forecast: GROWTH_READ)
  opportunities: {
    id: 'commercial.opportunities',
    service: 'commercial',
    path: '/api/v1/commercial/opportunities',
    query: { size: '200' },
    paged: true,
    maxPages: 3,
  },
  churnRisk: { id: 'commercial.churnRisk', service: 'commercial', path: '/api/v1/commercial/cx/churn-risk', query: { size: '100' } },
  revenueForecast: { id: 'commercial.revenueForecast', service: 'commercial', path: '/api/v1/commercial/growth/revenue-forecast', query: { months: '3' } },
} satisfies Record<string, EndpointSpec>;

export type EndpointKey = keyof typeof ENDPOINTS;
