import { brl, Decimal, ZERO, dec } from '../common/decimal.js';
import type { Source } from '../assistant/answer.js';
import type { Role } from '../auth/principal.js';
import { type Downstream, getAllPages, itemsOf, UpstreamError } from './downstream.js';
import { ENDPOINTS, type EndpointSpec, SERVICE_NAMES } from './endpoint-map.js';
import { aggregateInvoices, decomposeRevenue, linearForecast, type MonthAggregate, type RevenueVariance } from './analysis/revenue-variance.js';
import { daysBetween, decimal, int, shiftCompetence, str } from './read.js';
import type { ToolContext, ToolDefinition, ToolOutput } from './types.js';

type Rec = Record<string, unknown>;

const FINANCE: Role[] = ['ADMIN', 'EXECUTIVE', 'FINANCIAL_ANALYST', 'AUDITOR'];
const ALL: Role[] = ['ADMIN', 'EXECUTIVE', 'FINANCIAL_ANALYST', 'ENERGY_TRADER', 'SALES_MANAGER', 'SALES_REPRESENTATIVE', 'CUSTOMER_SUCCESS', 'AUDITOR'];

const CLOSED_INVOICE = new Set(['PAID', 'CANCELLED', 'CANCELED']);

function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const limitParam = { type: 'object', additionalProperties: false, properties: { limit: { type: 'integer', minimum: 1, maximum: 50 } } };

const source = (spec: EndpointSpec, url: string, retrievedAt: string, recordIds: (string | undefined)[]): Source => ({
  service: SERVICE_NAMES[spec.service],
  endpoint: `GET ${url}`,
  retrievedAt,
  recordIds: [...new Set(recordIds.filter((x): x is string => !!x))].slice(0, 50),
});

const limitOf = (ctx: ToolContext, args: { limit?: number }, d = 5) => Math.min(50, Math.max(1, args.limit ?? ctx.entities.limit ?? d));

// ---------- financial risk ----------
export interface RiskRow {
  customerId: string;
  customerName: string;
  cnpj?: string;
  exposure: Decimal;
  outstanding: Decimal;
  creditLimit: Decimal | null;
  utilizationPct: Decimal | null;
  overdueAmount: Decimal;
  overdueCount: number;
  maxDaysOverdue: number;
  riskRating?: string;
  score: number;
}

export function riskScore(r: Omit<RiskRow, 'score'>): number {
  const util = r.utilizationPct ? Math.min(150, r.utilizationPct.toNumber()) : 0;
  const base = r.outstanding.gt(0) ? r.outstanding : r.exposure;
  const overdueShare = base.gt(0) ? Math.min(1, r.overdueAmount.div(base).toNumber()) : r.overdueAmount.gt(0) ? 1 : 0;
  const rating = { A: 0, B: 5, C: 12, D: 20, E: 25 }[r.riskRating?.toUpperCase() ?? ''] ?? 0;
  return Math.round(Math.min(100, util * 0.3 + overdueShare * 35 + Math.min(20, r.maxDaysOverdue / 3) + rating));
}

function toRiskRow(r: Rec): RiskRow {
  const exposure = decimal(r, ['exposureBrl', 'openReceivablesBrl', 'outstandingBrl', 'exposure', 'openAmount', 'totalOpenBrl']) ?? ZERO;
  const creditLimit = decimal(r, ['creditLimitBrl', 'creditLimit']);
  const overdueAmount = decimal(r, ['overdue', 'overdueAmountBrl', 'overdueBrl', 'overdueAmount']) ?? ZERO;
  const outstanding = decimal(r, ['outstanding', 'outstandingBrl', 'openReceivablesBrl']) ?? exposure;
  let utilizationPct = decimal(r, ['utilizationPct', 'creditUtilizationPct', 'limitUtilizationPct']);
  if (!utilizationPct && creditLimit && creditLimit.gt(0)) utilizationPct = exposure.div(creditLimit).times(100);
  const base = {
    customerId: str(r, ['customerId', 'id']) ?? 'unknown',
    customerName: str(r, ['customerName', 'tradeName', 'legalName', 'name']) ?? 'Cliente sem nome',
    cnpj: str(r, ['cnpj', 'document']),
    exposure,
    outstanding,
    creditLimit,
    utilizationPct,
    overdueAmount,
    overdueCount: int(r, ['overdueInvoices', 'overdueCount', 'overdueInvoiceCount']) ?? 0,
    maxDaysOverdue: int(r, ['maxDaysOverdue', 'maxDaysPastDue', 'oldestOverdueDays', 'daysPastDue']) ?? 0,
    riskRating: str(r, ['riskRating', 'rating']),
  };
  return { ...base, score: riskScore(base) };
}

// ---------- invoices ----------
export interface InvoiceRow {
  invoiceId: string;
  number?: string;
  customerId?: string;
  customerName?: string;
  competence?: string;
  dueDate?: string;
  outstanding: Decimal;
  status: string;
  daysOverdue: number;
  priority: number;
  reason: string;
}

function toInvoiceRow(r: Rec, referenceDate: string): InvoiceRow {
  const amount = decimal(r, ['amount', 'amountBrl', 'totalBrl', 'total']) ?? ZERO;
  const paid = decimal(r, ['paidAmount', 'paidAmountBrl', 'amountPaid']) ?? ZERO;
  const outstanding = decimal(r, ['outstanding', 'outstandingAmount', 'outstandingBrl', 'openAmount', 'balanceBrl', 'balance']) ?? Decimal.max(ZERO, amount.minus(paid));
  const dueDate = str(r, ['dueDate']);
  const days = dueDate ? daysBetween(dueDate, referenceDate) : 0;
  const status = str(r, ['status']) ?? 'UNKNOWN';
  const daysOverdue = Math.max(0, days);
  const priority = Math.round(outstanding.toNumber() * (1 + daysOverdue / 30) * (status === 'OVERDUE' ? 1.5 : 1));
  const reason =
    daysOverdue > 0 ? `vencida há ${daysOverdue} dia(s)` : days >= -7 ? `vence em ${-days} dia(s)` : status === 'PARTIALLY_PAID' ? 'pagamento parcial' : 'em aberto';
  return {
    invoiceId: str(r, ['id', 'invoiceId']) ?? 'unknown',
    number: str(r, ['number', 'invoiceNumber']),
    customerId: str(r, ['customerId', 'customer.id']),
    customerName: str(r, ['customerName', 'customer.name', 'customer.tradeName']),
    competence: str(r, ['competence']),
    dueDate,
    outstanding,
    status,
    daysOverdue,
    priority,
    reason,
  };
}

// ---------- tools ----------
export function buildDomainTools(downstream: Downstream): ToolDefinition<any, any>[] {
  const financialRisk: ToolDefinition<{ limit?: number }, { rows: RiskRow[]; totalCustomers: number }> = {
    name: 'get_financial_risk',
    description: 'Customers ranked by credit risk: open receivables vs credit limit, overdue amount and days past due (financial-service).',
    parameters: limitParam,
    allowedRoles: FINANCE,
    domain: 'risco financeiro e crédito',
    async run(ctx, args) {
      const spec = ENDPOINTS.creditExposure;
      const res = await downstream.get(spec, ctx.caller);
      const rows = itemsOf<Rec>(res.body).map(toRiskRow);
      const sources = [source(spec, res.url, res.retrievedAt, [])];
      const warnings: string[] = [];
      const overdue = await getAllPages<Rec>(downstream, ENDPOINTS.overdueInvoices, ctx.caller).catch((e) => {
        if (e instanceof UpstreamError && !e.denied) {
          warnings.push('faturas vencidas indisponíveis; contagem e dias de atraso por cliente omitidos');
          return null;
        }
        throw e;
      });
      if (overdue) {
        const byCustomer = new Map<string, { count: number; maxDays: number }>();
        for (const inv of overdue.items.map((r) => toInvoiceRow(r, ctx.referenceDate))) {
          if (!inv.customerId) continue;
          const agg = byCustomer.get(inv.customerId) ?? { count: 0, maxDays: 0 };
          agg.count += 1;
          agg.maxDays = Math.max(agg.maxDays, inv.daysOverdue);
          byCustomer.set(inv.customerId, agg);
        }
        for (const row of rows) {
          const agg = byCustomer.get(row.customerId);
          if (!agg) continue;
          row.overdueCount = Math.max(row.overdueCount, agg.count);
          row.maxDaysOverdue = Math.max(row.maxDaysOverdue, agg.maxDays);
          row.score = riskScore(row);
        }
        sources.push(source(ENDPOINTS.overdueInvoices, overdue.url, overdue.retrievedAt, []));
        if (overdue.truncated) warnings.push('lista de faturas vencidas truncada pelo limite de paginação');
      }
      rows.sort((a, b) => b.score - a.score || b.overdueAmount.comparedTo(a.overdueAmount));
      const top = rows.slice(0, limitOf(ctx, args));
      sources[0] = source(spec, res.url, res.retrievedAt, top.map((r) => r.customerId));
      return { tool: 'get_financial_risk', result: { rows: top, totalCustomers: rows.length }, sources, warnings };
    },
  };

  const invoicesAttention: ToolDefinition<{ limit?: number }, { rows: InvoiceRow[]; overdueTotal: Decimal; overdueCount: number; dueSoonCount: number; truncated: boolean }> = {
    name: 'get_invoices_needing_attention',
    description: 'Overdue invoices and open invoices due within 7 days, prioritised by outstanding amount and days overdue (financial-service).',
    parameters: limitParam,
    allowedRoles: FINANCE,
    domain: 'faturas e cobrança',
    async run(ctx, args) {
      const overdue = await getAllPages<Rec>(downstream, ENDPOINTS.overdueInvoices, ctx.caller);
      const open = await getAllPages<Rec>(downstream, ENDPOINTS.invoicesDueSoon, ctx.caller, {
        dueFrom: ctx.referenceDate,
        dueTo: addDays(ctx.referenceDate, 7),
      });
      const overdueRows = overdue.items.map((r) => toInvoiceRow(r, ctx.referenceDate));
      const dueSoon = open.items
        .map((r) => toInvoiceRow(r, ctx.referenceDate))
        .filter((r) => !CLOSED_INVOICE.has(r.status) && r.status !== 'OVERDUE' && r.dueDate && daysBetween(ctx.referenceDate, r.dueDate) <= 7);
      const all = [...overdueRows, ...dueSoon].filter((r) => r.outstanding.gt(0)).sort((a, b) => b.priority - a.priority);
      const top = all.slice(0, limitOf(ctx, args));
      return {
        tool: 'get_invoices_needing_attention',
        result: {
          rows: top,
          overdueTotal: overdueRows.reduce((s, r) => s.plus(r.outstanding), ZERO),
          overdueCount: overdueRows.length,
          dueSoonCount: dueSoon.length,
          truncated: overdue.truncated || open.truncated,
        },
        sources: [
          source(ENDPOINTS.overdueInvoices, overdue.url, overdue.retrievedAt, top.filter((r) => r.status === 'OVERDUE').map((r) => r.invoiceId)),
          source(ENDPOINTS.invoicesDueSoon, open.url, open.retrievedAt, top.filter((r) => r.status !== 'OVERDUE').map((r) => r.invoiceId)),
        ],
        warnings: overdue.truncated || open.truncated ? ['lista de faturas truncada pelo limite de paginação'] : [],
      };
    },
  };

  const revenueVariance: ToolDefinition<{ competence?: string }, { variance: RevenueVariance; history: { competence: string; revenue: Decimal }[] }> = {
    name: 'get_revenue_variance',
    description:
      'Revenue for a competence month vs the previous month with variance drivers: volume, price, invoice count, churned and new customers (financial-service invoices + energy-trading-service dashboard).',
    parameters: { type: 'object', additionalProperties: false, properties: { competence: { type: 'string', pattern: '^\\d{4}-(0[1-9]|1[0-2])$' } } },
    allowedRoles: FINANCE,
    domain: 'receita e faturamento',
    async run(ctx, args) {
      const sources: Source[] = [];
      const warnings: string[] = [];
      const ref = ctx.referenceDate.slice(0, 7);
      const from = shiftCompetence(ref, -12);
      const dash = await downstream.get<Rec>(ENDPOINTS.tradingDashboard, ctx.caller, { from, to: shiftCompetence(ref, -1) }).catch((e) => {
        if (e instanceof UpstreamError && !e.denied) {
          warnings.push('volumes do energy-trading-service indisponíveis; decomposição preço × volume omitida');
          return null;
        }
        throw e;
      });
      const months = dash ? itemsOf<Rec>((dash.body as Rec)['months']) : [];
      const volumeBy = new Map<string, { mwh: Decimal | null; revenue: Decimal | null }>();
      for (const m of months) {
        const c = str(m, ['competence']);
        if (c) volumeBy.set(c, { mwh: decimal(m, ['billableMwh', 'consumedMwh']), revenue: decimal(m, ['revenueBrl']) });
      }
      if (dash) sources.push(source(ENDPOINTS.tradingDashboard, dash.url, dash.retrievedAt, []));

      const history = [...volumeBy.entries()]
        .filter(([, v]) => v.revenue?.gt(0))
        .map(([competence, v]) => ({ competence, revenue: v.revenue! }))
        .sort((a, b) => a.competence.localeCompare(b.competence));
      const start = history.at(-1)?.competence ?? shiftCompetence(ref, -1);
      let latestWithRevenue: string | undefined;
      for (const candidate of [start, shiftCompetence(start, -1), shiftCompetence(start, -2)]) {
        const probe = await downstream.get<Rec>(ENDPOINTS.invoicesByCompetence, ctx.caller, { competence: candidate, size: '1' });
        if (itemsOf(probe.body).length > 0) {
          latestWithRevenue = candidate;
          break;
        }
      }
      if (latestWithRevenue && latestWithRevenue !== start) {
        warnings.push(`${start} ainda não foi faturado no financial-service; a análise usa o último mês com faturas (${latestWithRevenue})`);
      }
      let current = args.competence ?? ctx.entities.competence;
      if (!current) current = ctx.entities.relativeMonth === 'previous' && latestWithRevenue ? shiftCompetence(latestWithRevenue, -1) : latestWithRevenue ?? shiftCompetence(ref, -1);
      const previous = shiftCompetence(current, -1);

      const aggregate = async (competence: string): Promise<MonthAggregate> => {
        const page = await getAllPages<Rec>(downstream, ENDPOINTS.invoicesByCompetence, ctx.caller, { competence });
        sources.push(source(ENDPOINTS.invoicesByCompetence, page.url, page.retrievedAt, []));
        if (page.truncated) warnings.push(`faturas de ${competence} truncadas pelo limite de paginação`);
        const agg = aggregateInvoices(
          competence,
          page.items.map((r) => ({
            customerId: str(r, ['customerId', 'customer.id']),
            customerName: str(r, ['customerName', 'customer.name']),
            amount: decimal(r, ['amount', 'amountBrl', 'totalBrl']),
            status: str(r, ['status']),
          })),
        );
        agg.mwh = volumeBy.get(competence)?.mwh ?? null;
        return agg;
      };
      const [prevAgg, currAgg] = [await aggregate(previous), await aggregate(current)];
      if (currAgg.invoiceCount === 0 && prevAgg.invoiceCount === 0) warnings.push(`nenhuma fatura encontrada para ${previous} e ${current}`);
      const variance = decomposeRevenue(prevAgg, currAgg);
      return { tool: 'get_revenue_variance', result: { variance, history }, sources, warnings };
    },
  };

  const profitability: ToolDefinition<{ limit?: number }, { rows: Rec[]; from?: string; to?: string; portfolioMarginPct?: Decimal | null }> = {
    name: 'get_contract_profitability',
    description: 'Lowest-margin sale contracts over the last 12 closed months (revenue, acquisition cost, margin) from the energy-trading-service dashboard.',
    parameters: limitParam,
    allowedRoles: ['ADMIN', 'EXECUTIVE', 'FINANCIAL_ANALYST', 'ENERGY_TRADER', 'AUDITOR'],
    domain: 'rentabilidade de contratos',
    async run(ctx, args) {
      const spec = ENDPOINTS.tradingDashboard;
      const res = await downstream.get<Rec>(spec, ctx.caller);
      const body = res.body ?? {};
      const rows = itemsOf<Rec>(body['bottomContracts'])
        .map((r) => ({
          contractId: str(r, ['contractId', 'id']) ?? 'unknown',
          code: str(r, ['code']) ?? '',
          counterpartyName: str(r, ['counterpartyName', 'customerName']) ?? '',
          submarket: str(r, ['submarket']),
          billableMwh: decimal(r, ['billableMwh']),
          revenue: decimal(r, ['revenueBrl']) ?? ZERO,
          cost: decimal(r, ['costBrl']) ?? ZERO,
          margin: decimal(r, ['marginBrl']) ?? ZERO,
          marginPct: decimal(r, ['marginPct']),
        }))
        .sort((a, b) => (a.marginPct ?? a.margin).comparedTo(b.marginPct ?? b.margin))
        .slice(0, limitOf(ctx, args));
      const months = itemsOf<Rec>(body['months']);
      const totRev = months.reduce((s, m) => s.plus(decimal(m, ['revenueBrl']) ?? ZERO), ZERO);
      const totMargin = months.reduce((s, m) => s.plus(decimal(m, ['grossMarginBrl']) ?? ZERO), ZERO);
      return {
        tool: 'get_contract_profitability',
        result: { rows, from: str(body, ['from']), to: str(body, ['to']), portfolioMarginPct: totRev.gt(0) ? totMargin.div(totRev).times(100) : null },
        sources: [source(spec, res.url, res.retrievedAt, rows.map((r) => r.contractId))],
        warnings: [],
      };
    },
  };

  const overrun: ToolDefinition<{ limit?: number }, { rows: Rec[]; total: number }> = {
    name: 'get_volume_overrun_risk',
    description: 'Active sale contracts whose consumption trend projects above the contracted volume plus flexibility band next month (energy-trading-service).',
    parameters: limitParam,
    allowedRoles: ['ADMIN', 'EXECUTIVE', 'ENERGY_TRADER', 'SALES_MANAGER', 'AUDITOR'],
    domain: 'consumo e volume contratado',
    async run(ctx, args) {
      const spec = ENDPOINTS.overconsumptionRisk;
      const res = await downstream.get<Rec[]>(spec, ctx.caller);
      const all = itemsOf<Rec>(res.body)
        .map((r) => ({
          contractId: str(r, ['contractId']) ?? 'unknown',
          code: str(r, ['code']) ?? '',
          customerId: str(r, ['customerId']),
          customerName: str(r, ['customerName', 'counterpartyName']) ?? '',
          contractedMwh: decimal(r, ['contractedMwh']),
          upperLimitMwh: decimal(r, ['upperLimitMwh']),
          projectedMwh: decimal(r, ['projectedMwh']),
          projectedPct: decimal(r, ['projectedPctOfContracted']),
          trendMwhPerMonth: decimal(r, ['trendMwhPerMonth']),
          monthsAnalysed: int(r, ['monthsAnalysed']),
          lastConsumedMwh: decimal(r, ['lastConsumedMwh']),
        }))
        .sort((a, b) => (b.projectedPct ?? ZERO).comparedTo(a.projectedPct ?? ZERO));
      const rows = all.slice(0, limitOf(ctx, args));
      return {
        tool: 'get_volume_overrun_risk',
        result: { rows, total: all.length },
        sources: [source(spec, res.url, res.retrievedAt, rows.map((r) => r.contractId))],
        warnings: [],
      };
    },
  };

  const anomalies: ToolDefinition<{ limit?: number }, { rows: Rec[]; total: number; from: string; to: string }> = {
    name: 'get_consumption_anomalies',
    description: 'Measurements whose consumption z-score versus the contract history exceeds the threshold, last 6 closed months (energy-trading-service).',
    parameters: limitParam,
    allowedRoles: ['ADMIN', 'EXECUTIVE', 'ENERGY_TRADER', 'FINANCIAL_ANALYST', 'AUDITOR'],
    domain: 'consumo e medição',
    async run(ctx, args) {
      const spec = ENDPOINTS.consumptionAnomalies;
      const ref = ctx.referenceDate.slice(0, 7);
      const from = shiftCompetence(ref, -6);
      const to = shiftCompetence(ref, -1);
      const res = await downstream.get<Rec[]>(spec, ctx.caller, { from, to });
      const all = itemsOf<Rec>(res.body)
        .map((r) => ({
          contractId: str(r, ['contractId']) ?? 'unknown',
          code: str(r, ['code']) ?? '',
          customerName: str(r, ['customerName']) ?? '',
          competence: str(r, ['competence']) ?? '',
          consumedMwh: decimal(r, ['consumedMwh']),
          contractedMwh: decimal(r, ['contractedMwh']),
          zScore: decimal(r, ['zScore']) ?? ZERO,
        }))
        .sort((a, b) => b.zScore.abs().comparedTo(a.zScore.abs()));
      const rows = all.slice(0, limitOf(ctx, args));
      return {
        tool: 'get_consumption_anomalies',
        result: { rows, total: all.length, from, to },
        sources: [source(spec, res.url, res.retrievedAt, rows.map((r) => r.contractId))],
        warnings: [],
      };
    },
  };

  const pipeline: ToolDefinition<{ limit?: number }, { rows: OpportunityRow[]; openCount: number; openValue: Decimal }> = {
    name: 'get_pipeline_priorities',
    description:
      'Open opportunities ranked by expected value (estimated value × probability) adjusted by stage and stalled time, with the reasons behind each rank (commercial-service; sales reps only see their own records).',
    parameters: limitParam,
    allowedRoles: ['ADMIN', 'EXECUTIVE', 'SALES_MANAGER', 'SALES_REPRESENTATIVE', 'AUDITOR'],
    domain: 'pipeline comercial',
    async run(ctx, args) {
      const spec = ENDPOINTS.opportunities;
      const page = await getAllPages<Rec>(downstream, spec, ctx.caller);
      const open = page.items.map((r) => toOpportunityRow(r, ctx.referenceDate)).filter((o) => !['CONTRACT_SIGNED', 'LOST', 'WON'].includes(o.stage));
      open.sort((a, b) => b.priorityScore - a.priorityScore);
      const rows = open.slice(0, limitOf(ctx, args));
      return {
        tool: 'get_pipeline_priorities',
        result: { rows, openCount: open.length, openValue: open.reduce((s, o) => s.plus(o.value), ZERO) },
        sources: [source(spec, page.url, page.retrievedAt, rows.map((r) => r.opportunityId))],
        warnings: page.truncated ? ['pipeline truncado pelo limite de paginação'] : [],
      };
    },
  };

  const churn: ToolDefinition<{ limit?: number }, { rows: ChurnRow[]; total: number }> = {
    name: 'get_churn_risk',
    description: 'Customers with the highest churn-risk score and the factors that explain it (commercial-service customer success).',
    parameters: limitParam,
    allowedRoles: ['ADMIN', 'EXECUTIVE', 'SALES_MANAGER', 'CUSTOMER_SUCCESS', 'AUDITOR'],
    domain: 'risco de churn',
    async run(ctx, args) {
      const spec = ENDPOINTS.churnRisk;
      const res = await downstream.get<Rec>(spec, ctx.caller);
      const all = itemsOf<Rec>(res.body).map(toChurnRow).sort((a, b) => b.score - a.score);
      const rows = all.slice(0, limitOf(ctx, args));
      return {
        tool: 'get_churn_risk',
        result: { rows, total: all.length },
        sources: [source(spec, res.url, res.retrievedAt, rows.map((r) => r.customerId))],
        warnings: [],
      };
    },
  };

  const forecast: ToolDefinition<Record<string, never>, ForecastResult> = {
    name: 'get_revenue_forecast',
    description:
      'Revenue forecast for the next 3 months: least-squares trend over the last 6 closed months (energy-trading-service dashboard), compared with billing already scheduled by active contracts (financial-service cash-flow).',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    allowedRoles: ['ADMIN', 'EXECUTIVE', 'FINANCIAL_ANALYST', 'SALES_MANAGER', 'AUDITOR'],
    domain: 'previsão de receita',
    async run(ctx) {
      const sources: Source[] = [];
      const warnings: string[] = [];
      const ref = ctx.referenceDate.slice(0, 7);
      const dash = await downstream.get<Rec>(ENDPOINTS.tradingDashboard, ctx.caller, { from: shiftCompetence(ref, -12), to: shiftCompetence(ref, -1) });
      sources.push(source(ENDPOINTS.tradingDashboard, dash.url, dash.retrievedAt, []));
      const history = itemsOf<Rec>(dash.body['months'])
        .map((m) => ({ competence: str(m, ['competence']) ?? '', revenue: decimal(m, ['revenueBrl']) ?? ZERO, mwh: decimal(m, ['billableMwh']) }))
        .filter((m) => m.competence && m.revenue.gt(0))
        .sort((a, b) => a.competence.localeCompare(b.competence));
      const last = history.at(-1)?.competence ?? shiftCompetence(ref, -1);
      const points: ForecastPoint[] = linearForecast(history.slice(-6).map((h) => ({ x: h.competence, y: h.revenue })), 3).map((p, i) => ({
        competence: shiftCompetence(last, i + 1),
        revenue: p.y,
      }));
      if (history.length < 6) warnings.push('histórico curto: previsão por tendência linear tem baixa confiabilidade');
      if (points.length) {
        const cash = await downstream
          .get<Rec>(ENDPOINTS.cashFlow, ctx.caller, { from: points[0].competence, to: points.at(-1)!.competence })
          .catch((e) => {
            if (e instanceof UpstreamError) return null;
            throw e;
          });
        if (cash) {
          const scheduled = new Map(itemsOf<Rec>(cash.body).map((m) => [str(m, ['month', 'competence']) ?? '', decimal(m, ['projectedScheduledBilling'])]));
          for (const p of points) p.scheduledBilling = scheduled.get(p.competence) ?? undefined;
          sources.push(source(ENDPOINTS.cashFlow, cash.url, cash.retrievedAt, []));
        }
      }
      let method = 'linear-trend-6m';
      const commercial = await downstream.get<Rec>(ENDPOINTS.revenueForecast, ctx.caller).catch((e) => {
        if (e instanceof UpstreamError) return null;
        throw e;
      });
      const contracted = commercial ? itemsOf<Rec>(commercial.body['months']) : [];
      if (commercial && contracted.length) {
        const byMonth = new Map(contracted.map((m) => [str(m, ['competence']) ?? '', m]));
        for (const p of points) {
          const m = byMonth.get(p.competence);
          if (!m) continue;
          p.contractedRecurring = decimal(m, ['recurringBrl']) ?? undefined;
          p.pipelineWeighted = decimal(m, ['pipelineWeightedBrl']) ?? undefined;
          p.commercialTotal = decimal(m, ['totalBrl']) ?? undefined;
        }
        if (points.some((p) => p.commercialTotal)) {
          method = 'linear-trend-6m+commercial-contracts-pipeline';
          sources.push(source(ENDPOINTS.revenueForecast, commercial.url, commercial.retrievedAt, []));
        }
      }
      return { tool: 'get_revenue_forecast', result: { history, points, method }, sources, warnings };
    },
  };

  return [financialRisk, invoicesAttention, revenueVariance, profitability, overrun, anomalies, pipeline, churn, forecast];
}

export interface ForecastPoint {
  competence: string;
  revenue: Decimal;
  scheduledBilling?: Decimal;
  contractedRecurring?: Decimal;
  pipelineWeighted?: Decimal;
  commercialTotal?: Decimal;
}

export interface ForecastResult {
  history: { competence: string; revenue: Decimal; mwh: Decimal | null }[];
  points: ForecastPoint[];
  method: string;
}

export interface OpportunityRow {
  opportunityId: string;
  title: string;
  customerName?: string;
  stage: string;
  value: Decimal;
  probabilityPct: number;
  expectedValue: Decimal;
  daysInStage: number | null;
  leadScore: number | null;
  priorityScore: number;
  reasons: string[];
}

const STAGE_WEIGHT: Record<string, number> = { NEW_LEAD: 0.6, QUALIFIED_LEAD: 0.8, CONTACT_ESTABLISHED: 0.9, PROPOSAL: 1.1, NEGOTIATION: 1.25 };
const STAGE_LABEL: Record<string, string> = {
  NEW_LEAD: 'novo lead',
  QUALIFIED_LEAD: 'lead qualificado',
  CONTACT_ESTABLISHED: 'contato estabelecido',
  PROPOSAL: 'proposta',
  NEGOTIATION: 'negociação',
};

export function toOpportunityRow(r: Rec, referenceDate: string): OpportunityRow {
  const stage = str(r, ['stage']) ?? 'UNKNOWN';
  const value = decimal(r, ['estimatedValueBrl', 'valueBrl', 'amountBrl', 'value']) ?? ZERO;
  const probabilityPct = int(r, ['probabilityPct', 'probability']) ?? 0;
  const expectedValue = value.times(probabilityPct).div(100);
  const enteredStage = str(r, ['stageEnteredAt', 'stageChangedAt', 'lastStageChangeAt', 'updatedAt']);
  const history = (r['stageHistory'] as Rec[] | undefined) ?? [];
  const lastMove = enteredStage ?? (history.length ? str(history[history.length - 1], ['at']) : undefined) ?? str(r, ['createdAt']);
  const daysInStage = int(r, ['daysInStage']) ?? (lastMove ? Math.max(0, daysBetween(lastMove, referenceDate)) : null);
  const leadScore = int(r, ['leadScore', 'score', 'lead.score']);
  const stalePenalty = daysInStage != null && daysInStage > 45 ? 0.8 : 1;
  const leadBoost = leadScore != null ? 0.9 + Math.min(100, leadScore) / 500 : 1;
  const priorityScore = Math.round(expectedValue.toNumber() * (STAGE_WEIGHT[stage] ?? 1) * stalePenalty * leadBoost);
  const reasons = [
    `valor estimado ${brl(value)} × probabilidade ${probabilityPct}% = valor esperado ${brl(expectedValue)}`,
    `estágio: ${STAGE_LABEL[stage] ?? stage}${STAGE_WEIGHT[stage] && STAGE_WEIGHT[stage] > 1 ? ' (mais próximo do fechamento)' : ''}`,
  ];
  if (daysInStage != null) reasons.push(daysInStage > 45 ? `parada há ${daysInStage} dias no estágio (penalidade de 20%)` : `${daysInStage} dia(s) no estágio atual`);
  if (leadScore != null) reasons.push(`score do lead ${leadScore}/100`);
  return {
    opportunityId: str(r, ['id', 'opportunityId']) ?? 'unknown',
    title: str(r, ['title', 'name']) ?? 'Oportunidade',
    customerName: str(r, ['customerName', 'companyName', 'lead.companyName', 'customer.tradeName']),
    stage,
    value,
    probabilityPct,
    expectedValue,
    daysInStage,
    leadScore,
    priorityScore,
    reasons,
  };
}

export interface ChurnRow {
  customerId: string;
  customerName: string;
  score: number;
  level: string;
  healthScore: number | null;
  factors: string[];
}

const CHURN_FACTOR_PT: Record<string, string> = {
  OVERDUE_INVOICES: 'faturas vencidas',
  LATE_PAYMENTS: 'pagamentos recorrentes após o vencimento',
  FAILED_PAYMENT: 'tentativa de pagamento falhou nos últimos 90 dias',
  DETRACTOR: 'última resposta de NPS detratora',
  SLA_BREACHES: 'SLAs de suporte violados',
  LOW_ENGAGEMENT: 'baixo engajamento (sem interação recente)',
  CONTRACT_EXPIRING: 'contrato vencendo sem oportunidade de renovação',
  LOW_HEALTH_SCORE: 'health score baixo',
};

function churnFactorLabel(f: Rec): string {
  const code = str(f, ['code']);
  const label = (code && CHURN_FACTOR_PT[code]) ?? str(f, ['explanation', 'description', 'label']) ?? code ?? '';
  const weight = int(f, ['weight']);
  return weight != null && label ? `${label} (+${weight})` : label;
}

function toChurnRow(r: Rec): ChurnRow {
  const rawFactors = (r['factors'] ?? r['riskFactors'] ?? r['reasons']) as unknown;
  const factors = Array.isArray(rawFactors)
    ? rawFactors.map((f) => (typeof f === 'string' ? f : churnFactorLabel(f as Rec))).filter(Boolean)
    : [];
  const score = int(r, ['churnRiskScore', 'riskScore', 'score', 'churnRisk.score']) ?? 0;
  return {
    customerId: str(r, ['customerId', 'id']) ?? 'unknown',
    customerName: str(r, ['customerName', 'tradeName', 'legalName', 'name']) ?? '',
    score,
    level: str(r, ['level', 'riskLevel', 'churnRisk.level']) ?? (score >= 50 ? 'HIGH' : score >= 25 ? 'MEDIUM' : 'LOW'),
    healthScore: int(r, ['healthScore']),
    factors,
  };
}

export const KNOWLEDGE_ROLES = ALL;
export { dec };
export type { ToolOutput };
