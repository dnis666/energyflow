import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { ApiClient, Competence, Decimal, IsoDate, IsoDateTime, Page, PageQuery, Uuid } from './api-client';

/** financial-service (Kotlin/Spring) — /api/v1/financial. Shapes mirror services/financial-service adapters/in/web. */

export type InvoiceStatus = 'OPEN' | 'PARTIALLY_PAID' | 'PAID' | 'OVERDUE' | 'CANCELLED' | 'RENEGOTIATED';
export type InvoiceKind = 'ENERGY' | 'LATE_FEE' | 'INSTALLMENT';
export type PaymentMethod = 'PIX' | 'BOLETO' | 'TED';

export interface Invoice {
  id: Uuid;
  number: string;
  kind: InvoiceKind;
  contractId: Uuid | null;
  customerId: Uuid;
  customerName: string | null;
  competence: Competence | null;
  issueDate: IsoDate;
  dueDate: IsoDate;
  amount: Decimal;
  paidAmount: Decimal;
  outstanding: Decimal;
  status: InvoiceStatus;
  source: string;
  installmentPlanId: Uuid | null;
  installmentNumber: number | null;
  version: number;
}

export interface InvoiceItem {
  description: string;
  quantityMwh: Decimal | null;
  unitPriceBrlMwh: Decimal | null;
  amount: Decimal;
}

export interface InvoicePayment {
  id: Uuid;
  amount: Decimal;
  feeAmount: Decimal;
  method: PaymentMethod;
  paidAt: IsoDateTime;
  providerReference: string | null;
  reconciled: boolean;
}

export interface InvoiceCharge {
  id: Uuid;
  amount: Decimal;
  method: PaymentMethod;
  status: string;
  providerReference: string;
  failureReason: string | null;
  createdAt: IsoDateTime;
}

export interface PaymentAttempt {
  id: Uuid;
  amount: Decimal;
  method: PaymentMethod;
  attemptedAt: IsoDateTime;
  status: string;
  failureReason: string | null;
  providerReference: string | null;
}

export interface InvoiceDetail {
  invoice: Invoice;
  items: InvoiceItem[];
  payments: InvoicePayment[];
  charges: InvoiceCharge[];
  attempts: PaymentAttempt[];
}

export interface LateFeeQuote {
  invoiceId: Uuid;
  outstanding: Decimal;
  dueDate: IsoDate;
  daysLate: number;
  fine: Decimal;
  interest: Decimal;
  total: Decimal;
  rule: string;
}

export interface IssueInvoiceRequest {
  contractId: Uuid;
  competence: Competence;
  billableMwh: Decimal;
  priceBrlMwh?: Decimal;
}

export interface ChargeRequest {
  amount?: Decimal;
  method: 'PIX' | 'BOLETO';
}

export interface Charge {
  id: Uuid;
  invoiceId: Uuid;
  amount: Decimal;
  method: PaymentMethod;
  status: string;
  providerReference: string;
  paymentCode: string;
  expiresAt: IsoDateTime;
  failureReason: string | null;
}

export interface ManualPaymentRequest {
  amount: Decimal;
  method: PaymentMethod;
  paidAt?: IsoDateTime;
  reference?: string;
}

export interface ManualPaymentResult {
  paymentId: Uuid;
  invoiceId: Uuid;
  amount: Decimal;
  feeAmount: Decimal;
  method: PaymentMethod;
  paidAt: IsoDateTime;
  providerReference: string | null;
  invoiceStatus: InvoiceStatus;
  invoicePaidAmount: Decimal;
}

export interface InvoiceQuery extends PageQuery {
  status?: string;
  customerId?: string;
  competence?: Competence;
  kind?: string;
  dueFrom?: IsoDate;
  dueTo?: IsoDate;
}

export type AgingCode = 'NOT_DUE' | 'DAYS_0_30' | 'DAYS_31_60' | 'DAYS_61_90' | 'DAYS_90_PLUS';

export interface Aging {
  asOf: IsoDate;
  buckets: { bucket: string; code: AgingCode; count: number; outstanding: Decimal }[];
  totalOutstanding: Decimal;
}

export interface InstallmentPlanRequest {
  invoiceIds: Uuid[];
  installments: number;
  firstDueDate: IsoDate;
  includeLateFees: boolean;
}

export interface InstallmentPlan {
  id: Uuid;
  customerId: Uuid;
  principal: Decimal;
  lateFees: Decimal;
  total: Decimal;
  renegotiatedInvoiceIds: Uuid[];
  installments: Invoice[];
}

export interface CreditExposure {
  customerId: Uuid;
  customerName: string;
  cnpj: string;
  riskRating: string | null;
  creditLimit: Decimal;
  outstanding: Decimal;
  overdue: Decimal;
  scheduledNext3Months: Decimal;
  exposure: Decimal;
  availableLimit: Decimal;
  utilizationPct: Decimal | null;
}

export interface Payment {
  id: Uuid;
  invoiceId: Uuid;
  invoiceNumber: string;
  customerId: Uuid;
  amount: Decimal;
  feeAmount: Decimal;
  method: PaymentMethod;
  paidAt: IsoDateTime;
  providerReference: string | null;
  reconciled: boolean;
}

export interface SupplierBill {
  id: Uuid;
  contractId: Uuid;
  supplierId: Uuid;
  supplierName: string;
  competence: Competence;
  issueDate: IsoDate;
  dueDate: IsoDate;
  volumeMwh: Decimal;
  amount: Decimal;
  paidAmount: Decimal;
  outstanding: Decimal;
  status: string;
}

export interface SupplierBillRequest {
  contractId: Uuid;
  competence: Competence;
  volumeMwh?: Decimal;
  amount?: Decimal;
  issueDate?: IsoDate;
  dueDate?: IsoDate;
}

export interface FinancialDashboard {
  from: Competence;
  to: Competence;
  asOf: IsoDate;
  kpis: {
    revenueRecognized: Decimal;
    received: Decimal;
    arOutstanding: Decimal;
    lateFeesOutstanding: Decimal;
    overdueAmount: Decimal;
    overdueCount: number;
    dsoDays: Decimal | null;
    apOutstanding: Decimal;
    cashPosition: Decimal;
    settlementResult: Decimal;
    defaultRatePct: Decimal | null;
  };
  monthly: { month: Competence; revenueRecognized: Decimal; invoiced: Decimal; received: Decimal; settlementResult: Decimal }[];
  computedInMs: number;
}

export interface CashFlowMonth {
  month: Competence;
  realizedInflow: Decimal;
  realizedOutflow: Decimal;
  realizedNet: Decimal;
  projectedReceivables: Decimal;
  projectedScheduledBilling: Decimal;
  projectedPayables: Decimal;
  projectedScheduledPayables: Decimal;
  projectedNet: Decimal;
}

export type ReconciliationResult = 'MATCHED' | 'MISSING_IN_LEDGER' | 'MISSING_AT_PROVIDER' | 'AMOUNT_MISMATCH';

export interface ProviderStatement {
  id: Uuid;
  periodFrom: IsoDate;
  periodTo: IsoDate;
  source: string;
  importedBy: string;
  importedAt: IsoDateTime;
  discrepancies: number;
  items: number;
}

export interface ReconciliationItem {
  result: ReconciliationResult;
  providerReference: string | null;
  paymentId: Uuid | null;
  ledgerAmount: Decimal | null;
  providerAmount: Decimal | null;
}

export interface ReconciliationReport {
  statementId: Uuid;
  periodFrom: IsoDate;
  periodTo: IsoDate;
  source: string;
  importedAt: IsoDateTime;
  summary: Record<ReconciliationResult, number>;
  items: Page<ReconciliationItem>;
}

export interface RangeQuery {
  from?: Competence;
  to?: Competence;
}

@Injectable({ providedIn: 'root' })
export class FinancialApi {
  private readonly api = inject(ApiClient);

  dashboard(q: RangeQuery): Observable<FinancialDashboard> {
    return this.api.list('/financial/dashboard', { ...q });
  }

  cashFlow(q: RangeQuery): Observable<CashFlowMonth[]> {
    return this.api.list('/financial/cash-flow', { ...q });
  }

  topRisk(limit = 20): Observable<CreditExposure[]> {
    return this.api.list('/financial/credit-exposure/top-risk', { limit });
  }

  invoices(q: InvoiceQuery): Observable<Page<Invoice>> {
    return this.api.list('/financial/invoices', { ...q });
  }

  invoice(id: string): Observable<InvoiceDetail> {
    return this.api.item(`/financial/invoices/${id}`);
  }

  lateFee(id: string, asOf?: IsoDate): Observable<LateFeeQuote> {
    return this.api.item(`/financial/invoices/${id}/late-fee`, { asOf });
  }

  issueInvoice(body: IssueInvoiceRequest): Observable<Invoice> {
    return this.api.post('/financial/invoices', body, { idempotent: true });
  }

  createCharge(id: string, body: ChargeRequest): Observable<Charge> {
    return this.api.post(`/financial/invoices/${id}/charges`, body, { idempotent: true });
  }

  registerPayment(id: string, body: ManualPaymentRequest): Observable<ManualPaymentResult> {
    return this.api.post(`/financial/invoices/${id}/payments`, body, { idempotent: true });
  }

  aging(asOf?: IsoDate): Observable<Aging> {
    return this.api.list('/financial/receivables/aging', { asOf });
  }

  overdueScan(): Observable<{ markedOverdue: number }> {
    return this.api.post('/financial/receivables/overdue-scan', {}, { idempotent: true });
  }

  createInstallmentPlan(body: InstallmentPlanRequest): Observable<InstallmentPlan> {
    return this.api.post('/financial/installment-plans', body, { idempotent: true });
  }

  installmentPlan(id: string): Observable<InstallmentPlan> {
    return this.api.item(`/financial/installment-plans/${id}`);
  }

  payments(q: PageQuery & { invoiceId?: string; from?: IsoDate; to?: IsoDate }): Observable<Page<Payment>> {
    return this.api.list('/financial/payments', { ...q });
  }

  payables(q: PageQuery & { status?: string }): Observable<Page<SupplierBill>> {
    return this.api.list('/financial/payables', { ...q });
  }

  registerBill(body: SupplierBillRequest): Observable<{ id: Uuid; amount: Decimal; dueDate: IsoDate; status: string }> {
    return this.api.post('/financial/payables', body, { idempotent: true });
  }

  payBill(id: string, body: { amount?: Decimal; paidAt?: IsoDateTime }): Observable<{ id: Uuid; amount: Decimal; paidAmount: Decimal; status: string }> {
    return this.api.post(`/financial/payables/${id}/payments`, body, { idempotent: true });
  }

  statements(): Observable<Page<ProviderStatement>> {
    return this.api.list<ProviderStatement[]>('/financial/reconciliation/statements').pipe(
      map((items) => ({ items, page: 0, size: items.length, total: items.length })),
    );
  }

  statement(id: string, q: PageQuery & { result?: string }): Observable<ReconciliationReport> {
    return this.api.item(`/financial/reconciliation/statements/${id}`, { ...q });
  }

  simulateStatement(periodFrom: IsoDate, periodTo: IsoDate): Observable<ReconciliationReport> {
    return this.api.post('/financial/reconciliation/statements/simulate', { periodFrom, periodTo }, { idempotent: true });
  }
}
