import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { ApiClient, Competence, Decimal, IsoDate, IsoDateTime, Page, PageQuery, Uuid } from './api-client';

/** energy-trading-service (Java/Spring) — /api/v1/energy. Shapes mirror services/energy-trading-service adapter/web DTOs. */

export type ContractStatus = 'DRAFT' | 'PENDING_APPROVAL' | 'APPROVED' | 'ACTIVE' | 'EXPIRED' | 'TERMINATED';
export type ContractType = 'SALE' | 'PURCHASE';
export type Submarket = 'SE' | 'S' | 'NE' | 'N';

export interface ContractSummary {
  id: Uuid;
  code: string;
  type: ContractType;
  status: ContractStatus;
  counterpartyName: string;
  submarket: Submarket;
  startDate: IsoDate;
  endDate: IsoDate;
  monthlyVolumeMwh: Decimal;
  priceBrlMwh: Decimal;
  flexibilityPct: Decimal;
  totalValueBrl: Decimal;
}

export interface EnergyContract extends ContractSummary {
  customerId: Uuid | null;
  supplierId: Uuid | null;
  counterpartyDocument: string | null;
  energySource: string | null;
  termMonths: number;
  priceIndex: string | null;
  adjustmentMonth: number;
  lastAdjustedYear: number | null;
  billingDay: number;
  paymentTermDays: number;
  renewalOfId: Uuid | null;
  originOpportunityId: Uuid | null;
  currentRevision: number;
  createdBy: string | null;
  approvedBy: string | null;
  approvedAt: IsoDateTime | null;
  activatedAt: IsoDateTime | null;
  terminatedAt: IsoDateTime | null;
  terminationReason: string | null;
  version: number;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
}

export type RevisionKind = 'ORIGINAL' | 'PROPOSAL' | 'AMENDMENT' | 'PRICE_ADJUSTMENT';

export interface ContractRevision {
  revisionNo: number;
  kind: RevisionKind;
  monthlyVolumeMwh: Decimal;
  priceBrlMwh: Decimal;
  flexibilityPct: Decimal;
  startDate: IsoDate;
  endDate: IsoDate;
  termMonths: number;
  effectiveFrom: IsoDate | null;
  reason: string | null;
  createdBy: string | null;
  createdAt: IsoDateTime;
}

export interface ContractAuditEntry {
  id: number;
  action: string;
  fromStatus: ContractStatus | null;
  toStatus: ContractStatus | null;
  actor: string | null;
  detail: string | null;
  correlationId: string | null;
  occurredAt: IsoDateTime;
}

export interface ConsumptionPoint {
  competence: Competence;
  contractedMwh: Decimal;
  consumedMwh: Decimal;
  billableMwh: Decimal;
  minMwh: Decimal;
  maxMwh: Decimal;
  deviationMwh: Decimal;
  deviationPct: Decimal;
  outsideBandMwh: Decimal;
  zScore: Decimal | null;
  anomaly: boolean;
}

export interface ProfitLine {
  competence: Competence;
  billableMwh: Decimal;
  priceBrlMwh: Decimal;
  unitCostBrlMwh: Decimal;
  costBasis: string;
  revenueBrl: Decimal;
  costBrl: Decimal;
  marginBrl: Decimal;
  marginPct: Decimal;
  settlementCostBrl: Decimal;
}

export interface ContractProfitability {
  contractId: Uuid;
  code: string;
  from: Competence;
  to: Competence;
  revenueBrl: Decimal;
  costBrl: Decimal;
  marginBrl: Decimal;
  marginPct: Decimal;
  settlementCostBrl: Decimal;
  months: ProfitLine[];
}

export interface PriceAdjustmentPreview {
  due: boolean;
  reason: string;
  competence: Competence;
  windowStart: string;
  windowEnd: string;
  factor: Decimal;
  currentPriceBrlMwh: Decimal;
  adjustedPriceBrlMwh: Decimal;
  simulatedIndex: boolean;
}

export interface RenewContractRequest {
  termMonths?: number;
  priceBrlMwh?: Decimal;
  monthlyVolumeMwh?: Decimal;
}

export interface ContractTermsRequest {
  monthlyVolumeMwh: Decimal;
  priceBrlMwh: Decimal;
  flexibilityPct: Decimal;
  startDate?: IsoDate;
  termMonths?: number;
  reason?: string;
}

export interface DashboardMonth {
  competence: Competence;
  purchasedMwh: Decimal;
  contractedSoldMwh: Decimal;
  consumedMwh: Decimal;
  billableMwh: Decimal;
  netPositionMwh: Decimal;
  revenueBrl: Decimal;
  acquisitionCostBrl: Decimal;
  grossMarginBrl: Decimal;
  grossMarginPct: Decimal;
  purchaseCostBrl: Decimal;
  settlementCostBrl: Decimal;
}

export interface PositionLine {
  submarket: Submarket;
  purchasedMwh: Decimal;
  soldMwh: Decimal;
  netMwh: Decimal;
  exposureBrl: Decimal;
}

export interface ContractResultLine {
  contractId: Uuid;
  code: string;
  counterpartyName: string;
  submarket: Submarket;
  status: string;
  billableMwh: Decimal;
  revenueBrl: Decimal;
  costBrl: Decimal;
  marginBrl: Decimal;
  marginPct: Decimal;
}

export interface ExpiringLine {
  contractId: Uuid;
  code: string;
  type: ContractType;
  counterpartyName: string;
  submarket: Submarket;
  endDate: IsoDate;
  daysToExpire: number;
  monthlyVolumeMwh: Decimal;
  priceBrlMwh: Decimal;
  renewalCreated: boolean;
}

export interface DeviationLine {
  contractId: Uuid;
  code: string;
  counterpartyName: string;
  competence: Competence;
  contractedMwh: Decimal;
  consumedMwh: Decimal;
  deviationMwh: Decimal;
  deviationPct: Decimal;
  outsideBandMwh: Decimal;
  settlementCostBrl: Decimal;
}

export interface EnergyDashboard {
  from: Competence;
  to: Competence;
  referenceDate: IsoDate;
  months: DashboardMonth[];
  netPositionBySubmarket: PositionLine[];
  topContracts: ContractResultLine[];
  bottomContracts: ContractResultLine[];
  expiringContracts: ExpiringLine[];
  deviations: {
    measurements: number;
    aboveBand: number;
    belowBand: number;
    aboveBandMwh: Decimal;
    belowBandMwh: Decimal;
    netDeviationMwh: Decimal;
    settlementCostBrl: Decimal;
    top: DeviationLine[];
  };
  meta: { pldSimulated: boolean; computeMillis: number; expiringWindowDays: number };
}

export interface PldPoint {
  submarket: Submarket;
  competence: Competence;
  priceBrlMwh: Decimal;
  simulated: boolean;
}

export interface SettlementPoint {
  competence: Competence;
  submarket: Submarket;
  purchasedMwh: Decimal;
  soldMwh: Decimal;
  netPositionMwh: Decimal;
  pldBrlMwh: Decimal;
  amountBrl: Decimal;
  direction: 'CREDIT' | 'DEBIT' | string;
  settledAt: IsoDateTime | null;
  simulated: boolean;
}

export interface ExposureView {
  competence: Competence;
  submarkets: (PositionLine & { pldBrlMwh: Decimal; position: string })[];
  totalExposureBrl: Decimal;
  pldSimulated: boolean;
}

export interface PortfolioView {
  from: Competence;
  to: Competence;
  result: { salesRevenueBrl: Decimal; purchaseCostBrl: Decimal; spotSettlementBrl: Decimal; resultBrl: Decimal; resultPct: Decimal };
}

export interface OverconsumptionRisk {
  contractId: Uuid;
  code: string;
  customerId: Uuid;
  customerName: string;
  contractedMwh: Decimal;
  upperLimitMwh: Decimal;
  projectedMwh: Decimal;
  projectedPctOfContracted: Decimal;
  trendMwhPerMonth: Decimal;
  monthsAnalysed: number;
  lastConsumedMwh: Decimal;
}

export interface AnomalyView {
  contractId: Uuid;
  code: string;
  customerName: string;
  competence: Competence;
  consumedMwh: Decimal;
  contractedMwh: Decimal;
  zScore: Decimal;
}

export interface Measurement {
  id: Uuid;
  contractId: Uuid;
  customerId: Uuid | null;
  consumerUnitId: Uuid | null;
  competence: Competence;
  consumedMwh: Decimal;
  contractedMwh: Decimal;
  minMwh: Decimal;
  maxMwh: Decimal;
  billableMwh: Decimal;
  deviationMwh: Decimal;
  deviationPct: Decimal;
  outsideBandMwh: Decimal;
  priceBrlMwh: Decimal;
  source: string;
  createdAt: IsoDateTime;
}

export interface ContractQuery extends PageQuery {
  status?: string;
  type?: string;
  submarket?: string;
  customerId?: string;
  supplierId?: string;
  q?: string;
}

export interface RangeQuery {
  from?: Competence;
  to?: Competence;
}

export function asPage<T>(items: T[]): Page<T> {
  return { items, page: 0, size: items.length, total: items.length };
}

@Injectable({ providedIn: 'root' })
export class EnergyApi {
  private readonly api = inject(ApiClient);

  dashboard(q: RangeQuery): Observable<EnergyDashboard> {
    return this.api.list('/energy/dashboard', { ...q });
  }

  exposure(competence?: Competence): Observable<ExposureView> {
    return this.api.list('/energy/analytics/exposure', { competence });
  }

  portfolio(q: RangeQuery): Observable<PortfolioView> {
    return this.api.list('/energy/analytics/portfolio', { ...q });
  }

  overconsumptionRisk(): Observable<OverconsumptionRisk[]> {
    return this.api.list('/energy/analytics/overconsumption-risk');
  }

  anomalies(q: RangeQuery): Observable<AnomalyView[]> {
    return this.api.list('/energy/analytics/anomalies', { ...q });
  }

  measurements(q: RangeQuery & PageQuery & { contractId?: string }): Observable<Page<Measurement>> {
    return this.api.list('/energy/measurements', { ...q });
  }

  pld(q: RangeQuery & { submarket?: string }): Observable<PldPoint[]> {
    return this.api.list('/energy/market/pld', { ...q });
  }

  settlements(q: RangeQuery & { submarket?: string }): Observable<Page<SettlementPoint>> {
    return this.api.list<SettlementPoint[]>('/energy/market/settlements', { ...q }).pipe(map(asPage));
  }

  contracts(q: ContractQuery): Observable<Page<ContractSummary>> {
    return this.api.list('/energy/contracts', { ...q });
  }

  contract(id: string): Observable<EnergyContract> {
    return this.api.item(`/energy/contracts/${id}`);
  }

  revisions(id: string): Observable<ContractRevision[]> {
    return this.api.list(`/energy/contracts/${id}/revisions`);
  }

  audit(id: string): Observable<ContractAuditEntry[]> {
    return this.api.list(`/energy/contracts/${id}/audit`);
  }

  consumption(id: string): Observable<ConsumptionPoint[]> {
    return this.api.list(`/energy/contracts/${id}/consumption`);
  }

  profitability(id: string, q: RangeQuery = {}): Observable<ContractProfitability> {
    return this.api.list(`/energy/contracts/${id}/profitability`, { ...q });
  }

  priceAdjustmentPreview(id: string): Observable<PriceAdjustmentPreview> {
    return this.api.list(`/energy/contracts/${id}/price-adjustment`);
  }

  submit(id: string): Observable<EnergyContract> {
    return this.api.post(`/energy/contracts/${id}/submit`, {});
  }

  approve(id: string): Observable<EnergyContract> {
    return this.api.post(`/energy/contracts/${id}/approve`, {});
  }

  reject(id: string, reason: string): Observable<EnergyContract> {
    return this.api.post(`/energy/contracts/${id}/reject`, { reason });
  }

  renew(id: string, body: RenewContractRequest): Observable<EnergyContract> {
    return this.api.post(`/energy/contracts/${id}/renew`, body);
  }

  terminate(id: string, reason: string): Observable<EnergyContract> {
    return this.api.post(`/energy/contracts/${id}/terminate`, { reason });
  }

  changeTerms(id: string, body: ContractTermsRequest): Observable<EnergyContract> {
    return this.api.put(`/energy/contracts/${id}/terms`, body);
  }

  applyPriceAdjustment(id: string): Observable<EnergyContract> {
    return this.api.post(`/energy/contracts/${id}/price-adjustment`, {});
  }
}
