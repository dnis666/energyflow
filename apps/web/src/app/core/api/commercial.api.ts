import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiClient, Competence, Decimal, IsoDate, IsoDateTime, Page, PageQuery, Uuid } from './api-client';

/**
 * commercial-service (NestJS) — /api/v1/commercial.
 * Shapes mirror services/commercial-service/src (controllers + services); packages/api-contracts is not published yet.
 * Money/energy/ratios travel as decimal strings; the UI only formats them.
 */

export type Submarket = 'SE' | 'S' | 'NE' | 'N';
export type Segment = 'INDUSTRIA' | 'AGRO' | 'VAREJO' | 'SAUDE' | 'SERVICOS' | 'NAO_INFORMADO';
export type CompanySize = 'MEDIO' | 'GRANDE' | 'CORPORATIVO' | 'NAO_INFORMADO';
export type LeadSource = 'INBOUND' | 'OUTBOUND' | 'INDICACAO' | 'EVENTO' | 'PARCEIRO';
export type LeadStatus = 'NEW' | 'QUALIFIED' | 'DISQUALIFIED' | 'CONVERTED';
export type CustomerStatus = 'PROSPECT' | 'ACTIVE' | 'CHURNED';
export type Stage = 'NEW_LEAD' | 'QUALIFIED_LEAD' | 'CONTACT_ESTABLISHED' | 'PROPOSAL' | 'NEGOTIATION' | 'CONTRACT_SIGNED' | 'LOST';
export type TimelineCategory = 'CRM' | 'FINANCIAL' | 'ENERGY' | 'CX';
export type HealthBand = 'HEALTHY' | 'ATTENTION' | 'AT_RISK';
export type RiskLevel = 'HIGH' | 'MEDIUM' | 'LOW';
export type TicketPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export type TicketStatus = 'OPEN' | 'IN_PROGRESS' | 'WAITING_CUSTOMER' | 'RESOLVED' | 'CLOSED';
export type SlaStatus = 'MET' | 'BREACHED' | 'AT_RISK' | 'ON_TRACK';

export const OPEN_STAGES: readonly Stage[] = ['NEW_LEAD', 'QUALIFIED_LEAD', 'CONTACT_ESTABLISHED', 'PROPOSAL', 'NEGOTIATION'];
export const STAGES: readonly Stage[] = [...OPEN_STAGES, 'CONTRACT_SIGNED', 'LOST'];

// ---------- Leads ----------
export interface Lead {
  id: Uuid;
  companyName: string;
  cnpj: string | null;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  personalDataMasked: boolean;
  source: LeadSource;
  segment: Segment | null;
  submarket: Submarket | null;
  state: string | null;
  estimatedMonthlyMwh: Decimal | null;
  currentDistributorBillBrl: Decimal | null;
  status: LeadStatus;
  score: number;
  ownerId: Uuid | null;
  ownerName: string | null;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
  qualifiedAt: IsoDateTime | null;
  disqualifiedAt: IsoDateTime | null;
  disqualifiedReason: string | null;
  version: number;
}

export interface LeadDetail extends Lead {
  scoreBreakdown: { volume: number; bill: number; source: number; segment: number; completeness: number };
}

export interface LeadQuery extends PageQuery {
  status?: string;
  ownerId?: string;
  source?: string;
  segment?: string;
  submarket?: string;
  q?: string;
}

// ---------- Customers ----------
export interface Customer {
  id: Uuid;
  legalName: string;
  tradeName: string | null;
  cnpj: string | null;
  segment: Segment;
  size: CompanySize;
  state: string | null;
  submarket: Submarket;
  status: CustomerStatus;
  creditLimitBrl: Decimal | null;
  riskRating: string | null;
  accountManagerId: Uuid | null;
  accountManagerName: string | null;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
  churnedAt: IsoDateTime | null;
  version: number;
}

export interface CustomerContact {
  id: Uuid;
  customerId: Uuid;
  name: string;
  role: string | null;
  email: string | null;
  phone: string | null;
  primary: boolean;
  personalDataMasked: boolean;
}

export interface ConsumerUnit {
  id: Uuid;
  code: string;
  distributor: string | null;
  submarket: Submarket | null;
  voltageClass: string | null;
  contractedDemandKw: Decimal | null;
}

export interface FinancialSnapshot {
  openAmount: Decimal;
  overdueAmount: Decimal;
  overdueInvoiceCount: number;
  invoiceCount: number;
  latePaymentCount: number;
  onTimePaymentCount: number;
  failedPaymentCount: number;
  lastPaymentAt: IsoDateTime | null;
  updatedAt: IsoDateTime;
}

export interface CustomerDetail extends Customer {
  contacts: CustomerContact[];
  consumerUnits: ConsumerUnit[];
  financialSnapshot: FinancialSnapshot | null;
  activeContracts: { count: number; monthlyVolumeMwh: Decimal; monthlyRevenueBrl: Decimal };
}

export interface CustomerContract {
  id: Uuid;
  code: string;
  type: string;
  status: string;
  submarket: Submarket | null;
  startDate: IsoDate;
  endDate: IsoDate;
  termMonths: number | null;
  monthlyVolumeMwh: Decimal;
  priceBrlMwh: Decimal;
  opportunityId: Uuid | null;
}

export interface TimelineEvent {
  id: string;
  category: TimelineCategory;
  type: string;
  title: string;
  occurredAt: IsoDateTime;
  referenceId: string | null;
  data: Record<string, unknown> | null;
}

export interface CustomerQuery extends PageQuery {
  segment?: string;
  companySize?: string;
  submarket?: string;
  state?: string;
  status?: string;
  accountManagerId?: string;
  q?: string;
}

export interface Segmentation {
  totalActiveOrProspect: number;
  bySegment: { key: string; count: number }[];
  bySize: { key: string; count: number }[];
  bySubmarket: { key: string; count: number }[];
  byState: { key: string; count: number }[];
}

// ---------- Pipeline ----------
export interface Opportunity {
  id: Uuid;
  title: string;
  stage: Stage;
  position: number;
  probabilityPct: number;
  leadId: Uuid | null;
  customerId: Uuid | null;
  contractId: Uuid | null;
  companyName: string | null;
  ownerId: Uuid | null;
  ownerName: string | null;
  monthlyVolumeMwh: Decimal | null;
  proposedPriceBrlMwh: Decimal | null;
  termMonths: number | null;
  startDate: IsoDate | null;
  estimatedValueBrl: Decimal | null;
  weightedValueBrl: Decimal | null;
  isRenewal: boolean;
  lostReason: string | null;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
  closedAt: IsoDateTime | null;
  daysInStage: number;
  version: number;
}

export interface StageHistory {
  id: Uuid;
  fromStage: Stage | null;
  toStage: Stage;
  changedAt: IsoDateTime;
  changedBy: string | null;
  changedByName: string | null;
  reason: string | null;
  daysInPreviousStage: number | null;
}

export interface BoardColumn {
  stage: Stage;
  probabilityPct: number;
  count: number;
  totalValueBrl: Decimal;
  weightedValueBrl: Decimal;
  hasMore: boolean;
  cards: Opportunity[];
}

export interface PipelineBoard {
  columns: BoardColumn[];
  totals: { openCount: number; openValueBrl: Decimal; weightedOpenValueBrl: Decimal };
  generatedAt: IsoDateTime;
}

export interface Proposal {
  monthlyVolumeMwh?: Decimal;
  proposedPriceBrlMwh?: Decimal;
  termMonths?: number;
  startDate?: IsoDate;
}

export interface MoveRequest {
  toStage: Stage;
  position: number;
  version: number;
  lostReason?: string;
  proposal?: Proposal;
}

export interface PipelineConversion {
  from: IsoDate;
  to: IsoDate;
  opportunities: number;
  won: number;
  lost: number;
  open: number;
  winRatePct: number | null;
  funnel: { stage: Stage; reached: number; conversionToNextPct: number | null; averageDaysInStage: number | null }[];
}

export interface SalesRep {
  id: Uuid;
  name: string;
  email: string | null;
  role: string;
  active: boolean;
  openLeads: number;
  openOpportunities: number;
  pipelineValueBrl: Decimal;
  weightedPipelineValueBrl: Decimal;
}

// ---------- Growth ----------
export interface GrowthMetrics {
  period: { from: IsoDate; to: IsoDate };
  referenceDate: IsoDate;
  generatedAt: IsoDateTime;
  leadConversion: { leads: number; qualified: number; converted: number; conversionRate: Decimal | null; qualificationRate: Decimal | null };
  winRate: { won: number; lost: number; winRate: Decimal | null };
  salesCycle: { deals: number; averageDays: number | null; medianDays: number | null };
  pipeline: {
    openOpportunities: number;
    unweightedBrl: Decimal;
    weightedBrl: Decimal;
    byStage: { stage: Stage; count: number; probabilityPct: number; unweightedBrl: Decimal; weightedBrl: Decimal }[];
  };
  cac: { marketingSpendBrl: Decimal; newCustomers: number; cacBrl: Decimal | null };
  churn: { activeAtStart: number; churned: number; churnRate: Decimal | null; monthlyChurnRate: Decimal | null };
  ltv: {
    arpaMonthlyBrl: Decimal | null;
    billedCustomerMonths: number;
    grossMargin: Decimal | null;
    expectedLifetimeMonths: number | null;
    ltvBrl: Decimal | null;
    ltvToCac: Decimal | null;
  };
  revenueRetention: {
    startCompetence: Competence;
    endCompetence: Competence;
    cohortCustomers: number;
    startRevenueBrl: Decimal;
    endRevenueBrl: Decimal;
    nrr: Decimal | null;
    grr: Decimal | null;
  };
  revenueForecast: { months: ForecastMonth[]; totalBrl: Decimal };
}

export interface ForecastMonth {
  competence: Competence;
  recurringBrl: Decimal;
  pipelineWeightedBrl: Decimal;
  totalBrl: Decimal;
}

export interface RevenueForecast {
  referenceDate: IsoDate;
  months: ForecastMonth[];
  totalBrl: Decimal;
  assumptions: { recurring: string; pipeline: string; stageProbabilityPct: Record<string, number> };
}

// ---------- Customer experience ----------
export interface HealthComponent {
  name: 'payment' | 'satisfaction' | 'support' | 'engagement' | 'consumption';
  weight: number;
  score: number | null;
  detail: string;
}

export interface HealthScoreRow {
  customerId: Uuid;
  legalName: string;
  accountManagerId: Uuid | null;
  score: number;
  band: HealthBand;
  components: HealthComponent[];
}

export interface HealthScorePage extends Page<HealthScoreRow> {
  summary: Record<HealthBand, number>;
}

export interface RiskFactor {
  code: string;
  weight: number;
  explanation: string;
}

export interface CustomerHealth {
  customerId: Uuid;
  legalName: string;
  score: number;
  band: HealthBand;
  components: HealthComponent[];
  churnRisk: { score: number; level: RiskLevel; factors: RiskFactor[] };
}

export interface ChurnRiskRow {
  customerId: Uuid;
  legalName: string;
  accountManagerId: Uuid | null;
  riskScore: number;
  level: RiskLevel;
  healthScore: number;
  factors: RiskFactor[];
}

export interface Renewal {
  contractId: Uuid;
  code: string;
  customerId: Uuid | null;
  legalName: string;
  accountManagerId: Uuid | null;
  endDate: IsoDate;
  daysToExpire: number;
  monthlyVolumeMwh: Decimal;
  priceBrlMwh: Decimal;
  monthlyRevenueBrl: Decimal;
  renewalOpportunityId: Uuid | null;
  renewalStage: Stage | null;
}

export interface Ticket {
  id: Uuid;
  customerId: Uuid;
  subject: string;
  description: string | null;
  category: string;
  priority: TicketPriority;
  status: TicketStatus;
  slaHours: number;
  assigneeId: Uuid | null;
  openedAt: IsoDateTime;
  resolvedAt: IsoDateTime | null;
  slaDueAt: IsoDateTime;
  slaStatus: SlaStatus;
  version: number;
}

export interface SlaSummary {
  openTickets: number;
  breached: number;
  atRisk: number;
  onTrack: number;
  byPriority: Record<string, Record<'BREACHED' | 'AT_RISK' | 'ON_TRACK', number>>;
  slaHoursByPriority: Record<string, number>;
  generatedAt: IsoDateTime;
}

export interface SatisfactionStats {
  nps: { responses: number; promoters: number; passives: number; detractors: number; score: number | null };
  csat: { responses: number; averageScore: number | null; satisfiedPct: number | null };
}

export interface Satisfaction extends SatisfactionStats {
  from: IsoDate;
  to: IsoDate;
  monthly: (SatisfactionStats & { competence: Competence })[];
}

export interface Survey {
  id: Uuid;
  customerId: Uuid;
  type: 'NPS' | 'CSAT';
  score: number;
  comment: string | null;
  answeredAt: IsoDateTime;
}

export interface Onboarding {
  id: Uuid;
  customerId: Uuid;
  legalName: string | null;
  contractId: Uuid | null;
  status: 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED';
  startedAt: IsoDateTime;
  completedAt: IsoDateTime | null;
  progressPct: number;
  steps: { code: string; sequence: number; status: string; completedAt: IsoDateTime | null; completedBy: string | null }[];
}

// ---------- Admin ----------
export interface DirectoryUser {
  id: string;
  username: string;
  name: string;
  email: string | null;
  roles: string[];
  source: string;
  active: boolean;
  managedBy: 'KEYCLOAK';
}

export interface PersonalDataAccess {
  id: Uuid;
  userId: string;
  username: string | null;
  resourceType: string;
  resourceId: string;
  fields: string[];
  correlationId: string | null;
  accessedAt: IsoDateTime;
}

export interface PeriodQuery {
  from?: IsoDate;
  to?: IsoDate;
}

@Injectable({ providedIn: 'root' })
export class CommercialApi {
  private readonly api = inject(ApiClient);
  private readonly base = '/commercial';

  // Leads
  leads(q: LeadQuery): Observable<Page<Lead>> {
    return this.api.list(`${this.base}/leads`, { ...q });
  }
  lead(id: string): Observable<LeadDetail> {
    return this.api.item(`${this.base}/leads/${id}`);
  }
  qualifyLead(id: string, version: number, createOpportunity = true): Observable<{ lead: Lead; opportunityId: Uuid | null }> {
    return this.api.post(`${this.base}/leads/${id}/qualify`, { version, createOpportunity }, { idempotent: true });
  }
  disqualifyLead(id: string, version: number, reason: string): Observable<Lead> {
    return this.api.post(`${this.base}/leads/${id}/disqualify`, { version, reason }, { idempotent: true });
  }

  // Customers
  customers(q: CustomerQuery): Observable<Page<Customer>> {
    return this.api.list(`${this.base}/customers`, { ...q });
  }
  segmentation(): Observable<Segmentation> {
    return this.api.list(`${this.base}/customers/segmentation`);
  }
  customer(id: string): Observable<CustomerDetail> {
    return this.api.item(`${this.base}/customers/${id}`);
  }
  customerContracts(id: string): Observable<CustomerContract[]> {
    return this.api.list(`${this.base}/customers/${id}/contracts`);
  }
  customerTimeline(id: string, q: PageQuery & { category?: string }): Observable<Page<TimelineEvent>> {
    return this.api.list(`${this.base}/customers/${id}/timeline`, { ...q });
  }
  customerHealth(id: string): Observable<CustomerHealth> {
    return this.api.list(`${this.base}/customers/${id}/health`);
  }

  // Pipeline
  board(q: { ownerId?: string; q?: string; limitPerStage?: number }): Observable<PipelineBoard> {
    return this.api.list(`${this.base}/pipeline/board`, { ...q });
  }
  conversion(q: PeriodQuery): Observable<PipelineConversion> {
    return this.api.list(`${this.base}/pipeline/conversion`, { ...q });
  }
  opportunity(id: string): Observable<Opportunity & { history: StageHistory[] }> {
    return this.api.item(`${this.base}/opportunities/${id}`);
  }
  opportunities(q: PageQuery & { stage?: string; ownerId?: string; customerId?: string; q?: string }): Observable<Page<Opportunity>> {
    return this.api.list(`${this.base}/opportunities`, { ...q });
  }
  moveOpportunity(id: string, body: MoveRequest): Observable<Opportunity> {
    return this.api.post(`${this.base}/opportunities/${id}/move`, body, { idempotent: true });
  }
  salesReps(): Observable<SalesRep[]> {
    return this.api.list(`${this.base}/sales-reps`);
  }

  // Growth
  growthMetrics(q: PeriodQuery): Observable<GrowthMetrics> {
    return this.api.list(`${this.base}/growth/metrics`, { ...q });
  }
  revenueForecast(months = 6): Observable<RevenueForecast> {
    return this.api.list(`${this.base}/growth/revenue-forecast`, { months });
  }

  // Customer experience
  healthScores(q: PageQuery & { band?: string }): Observable<HealthScorePage> {
    return this.api.list(`${this.base}/cx/health-scores`, { ...q });
  }
  churnRisk(q: PageQuery & { level?: string }): Observable<Page<ChurnRiskRow>> {
    return this.api.list(`${this.base}/cx/churn-risk`, { ...q });
  }
  renewals(withinDays = 120): Observable<Renewal[]> {
    return this.api.list(`${this.base}/cx/renewals`, { withinDays });
  }
  createRenewalOpportunity(contractId: string): Observable<{ opportunityId: Uuid; stage: Stage; ownerId: Uuid | null; startDate: IsoDate }> {
    return this.api.post(`${this.base}/cx/renewals/${contractId}/opportunity`, {}, { idempotent: true });
  }
  tickets(q: PageQuery & { status?: string; priority?: string; sla?: string; customerId?: string }): Observable<Page<Ticket>> {
    return this.api.list(`${this.base}/cx/tickets`, { ...q });
  }
  slaSummary(): Observable<SlaSummary> {
    return this.api.list(`${this.base}/cx/tickets/sla-summary`);
  }
  updateTicket(id: string, body: { version: number; status?: TicketStatus; priority?: TicketPriority }): Observable<Ticket> {
    return this.api.patch(`${this.base}/cx/tickets/${id}`, body);
  }
  satisfaction(q: PeriodQuery): Observable<Satisfaction> {
    return this.api.list(`${this.base}/cx/satisfaction`, { ...q });
  }
  surveys(q: PageQuery & { customerId?: string; type?: string }): Observable<Page<Survey>> {
    return this.api.list(`${this.base}/cx/surveys`, { ...q });
  }
  onboardings(q: PageQuery & { status?: string; customerId?: string }): Observable<Page<Onboarding>> {
    return this.api.list(`${this.base}/cx/onboardings`, { ...q });
  }

  // Admin
  users(q: PageQuery & { role?: string; q?: string }): Observable<Page<DirectoryUser>> {
    return this.api.list(`${this.base}/admin/users`, { ...q });
  }
  personalDataAccessLog(q: PageQuery): Observable<Page<PersonalDataAccess>> {
    return this.api.list(`${this.base}/admin/personal-data-access-log`, { ...q });
  }
}
