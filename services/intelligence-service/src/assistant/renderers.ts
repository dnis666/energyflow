import { brl, Decimal, num, pct, ZERO } from '../common/decimal.js';
import type { ChurnRow, ForecastPoint, ForecastResult, InvoiceRow, OpportunityRow, RiskRow } from '../tools/domain-tools.js';
import type { RevenueVariance } from '../tools/analysis/revenue-variance.js';
import { competenceLabel } from '../tools/read.js';
import type { ToolName, ToolOutput } from '../tools/types.js';
import type { KnowledgeHit } from '../knowledge/knowledge-base.service.js';
import type { AnswerData, Finding, Intent, Severity, SuggestedActionProposal } from './answer.js';

export interface Rendered {
  answer: string;
  findings: Finding[];
  data: AnswerData;
  suggestedActions: SuggestedActionProposal[];
}

type Outputs = Map<ToolName, ToolOutput<any>>;

const s = (d: Decimal | null | undefined, places = 2) => (d == null ? null : d.toFixed(places));
const action = (type: SuggestedActionProposal['type'], description: string, kind?: string, id?: string): SuggestedActionProposal => ({
  type,
  description,
  requiresApproval: true,
  ...(kind && id ? { target: { kind, id } } : {}),
});

/** Converts Decimal instances to strings so results are JSON-safe (money/energy stay string decimals). */
export function jsonSafe<T>(value: T): unknown {
  if (value instanceof Decimal) return value.toFixed();
  if (Array.isArray(value)) return value.map(jsonSafe);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) if (v !== undefined) out[k] = jsonSafe(v);
    return out;
  }
  return value;
}

function renderFinancialRisk(o: ToolOutput<{ rows: RiskRow[]; totalCustomers: number }>): Rendered {
  const { rows, totalCustomers } = o.result;
  if (!rows.length) return { answer: 'Não há clientes com exposição de crédito registrada para a sua organização.', findings: [], data: {}, suggestedActions: [] };
  const sev = (r: RiskRow): Severity => (r.score >= 70 ? 'CRITICAL' : r.score >= 50 ? 'HIGH' : r.score >= 30 ? 'MEDIUM' : 'LOW');
  const lines = rows.map((r, i) => {
    const parts = [`exposição ${brl(r.exposure)}`];
    if (r.utilizationPct) parts.push(`${pct(r.utilizationPct)} do limite de crédito`);
    if (r.overdueAmount.gt(0)) parts.push(`${brl(r.overdueAmount)} vencidos${r.maxDaysOverdue ? ` (até ${r.maxDaysOverdue} dias de atraso)` : ''}`);
    if (r.riskRating) parts.push(`rating ${r.riskRating}`);
    return `${i + 1}. ${r.customerName}${r.cnpj ? ` (CNPJ ${r.cnpj})` : ''} — score ${r.score}/100: ${parts.join(', ')}.`;
  });
  const top = rows[0];
  return {
    answer: `Os ${rows.length} clientes com maior risco financeiro (de ${totalCustomers} com exposição) são:\n${lines.join('\n')}\nO score combina uso do limite de crédito, parcela vencida do saldo em aberto, dias de atraso e rating; os valores vêm do financial-service.`,
    findings: rows.map((r) => ({
      title: `${r.customerName}: risco ${sev(r) === 'CRITICAL' ? 'crítico' : sev(r) === 'HIGH' ? 'alto' : sev(r) === 'MEDIUM' ? 'médio' : 'baixo'}`,
      detail: `Exposição ${brl(r.exposure)}${r.creditLimit ? ` para limite de ${brl(r.creditLimit)}` : ''}; vencido ${brl(r.overdueAmount)} em ${r.overdueCount} fatura(s).`,
      severity: sev(r),
    })),
    data: {
      table: {
        columns: ['customerId', 'customerName', 'cnpj', 'riskScore', 'exposureBrl', 'creditLimitBrl', 'utilizationPct', 'overdueAmountBrl', 'overdueInvoices', 'maxDaysOverdue'],
        rows: rows.map((r) => [r.customerId, r.customerName, r.cnpj ?? null, r.score, s(r.exposure), s(r.creditLimit), s(r.utilizationPct), s(r.overdueAmount), r.overdueCount, r.maxDaysOverdue]),
      },
    },
    suggestedActions: [
      action('REVIEW_CREDIT_LIMIT', `Revisar limite de crédito e garantias de ${top.customerName} (score ${top.score}).`, 'customer', top.customerId),
      ...(top.overdueAmount.gt(0) ? [action('CONTACT_CUSTOMER', `Contatar ${top.customerName} sobre ${brl(top.overdueAmount)} vencidos.`, 'customer', top.customerId)] : []),
    ],
  };
}

function renderInvoices(o: ToolOutput<{ rows: InvoiceRow[]; overdueTotal: Decimal; overdueCount: number; dueSoonCount: number }>): Rendered {
  const { rows, overdueTotal, overdueCount, dueSoonCount } = o.result;
  if (!rows.length) return { answer: 'Nenhuma fatura vencida ou vencendo nos próximos 7 dias.', findings: [], data: {}, suggestedActions: [] };
  const lines = rows.map((r, i) => `${i + 1}. ${r.number ?? r.invoiceId}${r.customerName ? ` (${r.customerName})` : ''} — ${brl(r.outstanding)} em aberto, ${r.reason}.`);
  return {
    answer: `Há ${overdueCount} fatura(s) vencida(s) somando ${brl(overdueTotal)} e ${dueSoonCount} vencendo em até 7 dias. Priorize, pela combinação de valor em aberto e dias de atraso:\n${lines.join('\n')}`,
    findings: rows.map((r) => ({
      title: `${r.number ?? r.invoiceId}: ${r.reason}`,
      detail: `${brl(r.outstanding)} em aberto${r.dueDate ? `, vencimento ${r.dueDate}` : ''}${r.competence ? `, competência ${r.competence}` : ''}.`,
      severity: r.daysOverdue > 60 ? 'CRITICAL' : r.daysOverdue > 15 ? 'HIGH' : r.daysOverdue > 0 ? 'MEDIUM' : 'LOW',
    })),
    data: {
      table: {
        columns: ['invoiceId', 'number', 'customerName', 'competence', 'dueDate', 'outstandingBrl', 'status', 'daysOverdue'],
        rows: rows.map((r) => [r.invoiceId, r.number ?? null, r.customerName ?? null, r.competence ?? null, r.dueDate ?? null, s(r.outstanding), r.status, r.daysOverdue]),
      },
    },
    suggestedActions: rows
      .filter((r) => r.daysOverdue > 0)
      .slice(0, 3)
      .map((r) => action('RENEGOTIATE_INVOICE', `Avaliar renegociação da fatura ${r.number ?? r.invoiceId} (${brl(r.outstanding)}, ${r.daysOverdue} dias de atraso).`, 'invoice', r.invoiceId)),
  };
}

const DRIVER_LABEL: Record<string, string> = {
  VOLUME: 'efeito volume',
  PRICE: 'efeito preço',
  FEWER_INVOICES: 'quantidade de faturas',
  CHURN: 'clientes que deixaram de ser faturados',
  NEW_CUSTOMERS: 'clientes novos',
  EXISTING_CUSTOMERS: 'clientes recorrentes',
};

function renderRevenue(o: ToolOutput<{ variance: RevenueVariance; history: { competence: string; revenue: Decimal }[] }>): Rendered {
  const v = o.result.variance;
  const cur = competenceLabel(v.current.competence);
  const prev = competenceLabel(v.previous.competence);
  if (v.current.revenue.isZero() && v.previous.revenue.isZero()) {
    return { answer: `Não encontrei faturamento para ${prev} nem ${cur}; não é possível explicar a variação.`, findings: [], data: {}, suggestedActions: [] };
  }
  const verb = v.direction === 'DOWN' ? 'caiu' : v.direction === 'UP' ? 'subiu' : 'ficou estável';
  const head = `A receita faturada de ${cur} ${verb}: ${brl(v.current.revenue)} contra ${brl(v.previous.revenue)} em ${prev} (${v.delta.isNegative() ? '' : '+'}${brl(v.delta)}${v.deltaPct ? `, ${v.deltaPct.isNegative() ? '' : '+'}${pct(v.deltaPct)}` : ''}).`;
  const ranked = [...v.drivers].filter((d) => d.code === 'VOLUME' || d.code === 'PRICE' || d.code === 'CHURN' || d.code === 'FEWER_INVOICES').sort((a, b) => a.amount.comparedTo(b.amount));
  const lines = ranked.map((d) => `- ${DRIVER_LABEL[d.code]}: ${d.amount.isNegative() ? '' : '+'}${brl(d.amount)} (${d.detail})`);
  if (v.direction !== 'DOWN' && !lines.length) lines.push('- sem dados de volume ou clientes para decompor a variação');
  const lost = v.lostCustomers.slice(0, 3).map((c) => `${c.name ?? c.customerId} (${brl(c.revenue)})`);
  const decl = v.topDecliners.slice(0, 3).map((c) => `${c.name ?? c.customerId} (${brl(c.delta)})`);
  const explanation = [
    head,
    'Principais fatores (a decomposição preço × volume é exata; a ponte por clientes é complementar):',
    ...lines,
    ...(lost.length ? [`Clientes sem fatura em ${cur}: ${lost.join(', ')}.`] : []),
    ...(decl.length ? [`Maiores quedas entre clientes recorrentes: ${decl.join(', ')}.`] : []),
  ];
  const findings: Finding[] = ranked
    .filter((d) => d.amount.isNegative())
    .map((d) => ({
      title: `${DRIVER_LABEL[d.code]}: ${brl(d.amount)}`,
      detail: d.detail,
      severity: v.previous.revenue.gt(0) && d.amount.abs().div(v.previous.revenue).gt(0.05) ? 'HIGH' : 'MEDIUM',
    }));
  return {
    answer: explanation.join('\n'),
    findings,
    data: {
      table: {
        columns: ['driver', 'amountBrl', 'detail'],
        rows: v.drivers.map((d) => [d.code, d.amount.toFixed(2), d.detail]),
      },
      series: [{ name: 'revenueBrl', points: o.result.history.map((h) => ({ x: h.competence, y: h.revenue.toFixed(2) })) }],
      comparison: {
        current: { competence: v.current.competence, revenueBrl: v.current.revenue.toFixed(2), invoices: v.current.invoiceCount, billableMwh: s(v.current.mwh, 3) },
        previous: { competence: v.previous.competence, revenueBrl: v.previous.revenue.toFixed(2), invoices: v.previous.invoiceCount, billableMwh: s(v.previous.mwh, 3) },
      },
    },
    suggestedActions: v.lostCustomers
      .slice(0, 2)
      .map((c) => action('CONTACT_CUSTOMER', `Verificar por que ${c.name ?? c.customerId} não foi faturado em ${cur} (faturou ${brl(c.revenue)} em ${prev}).`, 'customer', c.customerId)),
  };
}

function renderProfitability(o: ToolOutput<{ rows: any[]; from?: string; to?: string; portfolioMarginPct?: Decimal | null }>): Rendered {
  const { rows, from, to, portfolioMarginPct } = o.result;
  if (!rows.length) return { answer: 'O energy-trading-service não retornou contratos com margem calculada no período.', findings: [], data: {}, suggestedActions: [] };
  const lines = rows.map((r, i) => `${i + 1}. ${r.code} (${r.counterpartyName}) — margem ${brl(r.margin)}${r.marginPct ? ` (${pct(r.marginPct)})` : ''} sobre receita de ${brl(r.revenue)}.`);
  const period = from && to ? ` entre ${from} e ${to}` : '';
  return {
    answer: `Contratos de venda com menor rentabilidade${period}:\n${lines.join('\n')}${portfolioMarginPct ? `\nPara comparação, a margem bruta média da carteira no período é ${pct(portfolioMarginPct)}.` : ''}\nMargem = receita faturada − custo de aquisição da energia (preço médio de compra) − custo de liquidação no PLD simulado.`,
    findings: rows.map((r) => ({
      title: `${r.code}: margem ${r.marginPct ? pct(r.marginPct) : brl(r.margin)}`,
      detail: `Receita ${brl(r.revenue)}, custo ${brl(r.cost)}${r.billableMwh ? `, ${num(r.billableMwh, 3)} MWh faturáveis` : ''}.`,
      severity: r.margin.isNegative() ? 'HIGH' : r.marginPct && r.marginPct.lt(5) ? 'MEDIUM' : 'LOW',
    })),
    data: {
      table: {
        columns: ['contractId', 'code', 'counterpartyName', 'revenueBrl', 'costBrl', 'marginBrl', 'marginPct'],
        rows: rows.map((r) => [r.contractId, r.code, r.counterpartyName, s(r.revenue), s(r.cost), s(r.margin), s(r.marginPct)]),
      },
    },
    suggestedActions: rows
      .filter((r) => r.margin.isNegative() || (r.marginPct && r.marginPct.lt(5)))
      .slice(0, 2)
      .map((r) => action('REVIEW_CONTRACT_PRICING', `Revisar preço/estratégia de compra do contrato ${r.code} (margem ${r.marginPct ? pct(r.marginPct) : brl(r.margin)}).`, 'contract', r.contractId)),
  };
}

function renderOverrun(o: ToolOutput<{ rows: any[]; total: number }>): Rendered {
  const { rows, total } = o.result;
  if (!rows.length) return { answer: 'Nenhum contrato ativo projeta consumo acima da faixa de flexibilidade no próximo mês.', findings: [], data: {}, suggestedActions: [] };
  const lines = rows.map(
    (r, i) =>
      `${i + 1}. ${r.customerName} (${r.code}) — projeção ${r.projectedMwh ? `${num(r.projectedMwh, 3)} MWh` : 'n/d'}${r.projectedPct ? ` = ${pct(r.projectedPct)} do contratado` : ''}; limite superior ${r.upperLimitMwh ? `${num(r.upperLimitMwh, 3)} MWh` : 'n/d'}${r.trendMwhPerMonth ? `, tendência ${r.trendMwhPerMonth.isNegative() ? '' : '+'}${num(r.trendMwhPerMonth, 3)} MWh/mês` : ''}.`,
  );
  return {
    answer: `${total} contrato(s) projetam consumo acima do volume contratado + flexibilidade no próximo mês. Os mais críticos:\n${lines.join('\n')}\nA projeção usa a tendência linear das últimas medições de cada contrato; o excedente fora da banda é liquidado ao PLD (simulado).`,
    findings: rows.map((r) => ({
      title: `${r.customerName}: ${r.projectedPct ? pct(r.projectedPct) : 'acima'} do contratado`,
      detail: `Contrato ${r.code}; contratado ${r.contractedMwh ? num(r.contractedMwh, 3) : 'n/d'} MWh, último consumo ${r.lastConsumedMwh ? num(r.lastConsumedMwh, 3) : 'n/d'} MWh.`,
      severity: r.projectedPct && r.projectedPct.gt(130) ? 'HIGH' : 'MEDIUM',
    })),
    data: {
      table: {
        columns: ['contractId', 'code', 'customerName', 'contractedMwh', 'upperLimitMwh', 'projectedMwh', 'projectedPctOfContracted'],
        rows: rows.map((r) => [r.contractId, r.code, r.customerName, s(r.contractedMwh, 3), s(r.upperLimitMwh, 3), s(r.projectedMwh, 3), s(r.projectedPct)]),
      },
    },
    suggestedActions: rows.slice(0, 2).map((r) => action('REVIEW_CONTRACTED_VOLUME', `Propor aditivo de volume ou compra adicional para ${r.customerName} (${r.code}).`, 'contract', r.contractId)),
  };
}

function renderAnomalies(o: ToolOutput<{ rows: any[]; total: number; from: string; to: string }>): Rendered {
  const { rows, total, from, to } = o.result;
  if (!rows.length) return { answer: `Nenhuma medição anômala entre ${from} e ${to}.`, findings: [], data: {}, suggestedActions: [] };
  const lines = rows.map((r, i) => `${i + 1}. ${r.customerName} (${r.code}), ${r.competence}: ${r.consumedMwh ? num(r.consumedMwh, 3) : 'n/d'} MWh vs ${r.contractedMwh ? num(r.contractedMwh, 3) : 'n/d'} MWh contratados (z-score ${num(r.zScore, 2)}).`);
  return {
    answer: `${total} medição(ões) fora do padrão histórico entre ${from} e ${to}. As mais extremas:\n${lines.join('\n')}`,
    findings: rows.map((r) => ({ title: `${r.customerName} em ${r.competence}`, detail: `z-score ${num(r.zScore, 2)} em relação ao histórico do próprio contrato.`, severity: r.zScore.abs().gt(3) ? 'HIGH' : 'MEDIUM' })),
    data: { table: { columns: ['contractId', 'code', 'customerName', 'competence', 'consumedMwh', 'contractedMwh', 'zScore'], rows: rows.map((r) => [r.contractId, r.code, r.customerName, r.competence, s(r.consumedMwh, 3), s(r.contractedMwh, 3), s(r.zScore)]) } },
    suggestedActions: rows.slice(0, 2).map((r) => action('INVESTIGATE_CONSUMPTION', `Validar a medição de ${r.competence} de ${r.customerName} com a distribuidora (z-score ${num(r.zScore, 2)}).`, 'contract', r.contractId)),
  };
}

function renderPipeline(o: ToolOutput<{ rows: OpportunityRow[]; openCount: number; openValue: Decimal }>): Rendered {
  const { rows, openCount, openValue } = o.result;
  if (!rows.length) return { answer: 'Não há oportunidades abertas visíveis para o seu perfil.', findings: [], data: {}, suggestedActions: [] };
  const lines = rows.map((r, i) => `${i + 1}. ${r.title}${r.customerName ? ` — ${r.customerName}` : ''}: ${r.reasons.join('; ')}.`);
  return {
    answer: `Das ${openCount} oportunidades abertas (${brl(openValue)} em valor estimado), priorize:\n${lines.join('\n')}\nCritério: valor esperado (valor × probabilidade), com peso maior para estágios próximos do fechamento e penalidade para oportunidades paradas há mais de 45 dias.`,
    findings: rows.map((r) => ({ title: r.title, detail: r.reasons.join('; '), severity: r.daysInStage != null && r.daysInStage > 45 ? 'MEDIUM' : 'INFO' })),
    data: {
      table: {
        columns: ['opportunityId', 'title', 'stage', 'estimatedValueBrl', 'probabilityPct', 'expectedValueBrl', 'daysInStage', 'priorityScore'],
        rows: rows.map((r) => [r.opportunityId, r.title, r.stage, s(r.value), r.probabilityPct, s(r.expectedValue), r.daysInStage, r.priorityScore]),
      },
    },
    suggestedActions: rows.slice(0, 3).map((r) => action('PRIORITIZE_OPPORTUNITY', `Priorizar a oportunidade "${r.title}" (valor esperado ${brl(r.expectedValue)}).`, 'opportunity', r.opportunityId)),
  };
}

function renderChurn(o: ToolOutput<{ rows: ChurnRow[]; total: number }>): Rendered {
  const { rows, total } = o.result;
  if (!rows.length) return { answer: 'Nenhum cliente com risco de churn calculado.', findings: [], data: {}, suggestedActions: [] };
  const label = (l: string) => (l === 'HIGH' ? 'alto' : l === 'MEDIUM' ? 'médio' : 'baixo');
  const lines = rows.map((r, i) => `${i + 1}. ${r.customerName} — risco ${label(r.level)} (${r.score}/100)${r.factors.length ? `: ${r.factors.slice(0, 3).join('; ')}` : ''}.`);
  return {
    answer: `Clientes com maior risco de churn (de ${total} avaliados):\n${lines.join('\n')}\nO score soma pesos de fatores (faturas vencidas, atrasos recorrentes, NPS detrator, SLAs violados, baixo engajamento, contrato vencendo sem renovação, health score baixo).`,
    findings: rows.map((r) => ({ title: `${r.customerName}: risco ${label(r.level)}`, detail: r.factors.join('; ') || 'sem fatores detalhados', severity: r.level === 'HIGH' ? 'HIGH' : r.level === 'MEDIUM' ? 'MEDIUM' : 'LOW' })),
    data: { table: { columns: ['customerId', 'customerName', 'churnRiskScore', 'level', 'healthScore', 'factors'], rows: rows.map((r) => [r.customerId, r.customerName, r.score, r.level, r.healthScore, r.factors.join(' | ')]) } },
    suggestedActions: rows.filter((r) => r.level === 'HIGH').slice(0, 2).map((r) => action('RETENTION_PLAN', `Abrir plano de retenção para ${r.customerName} (risco ${r.score}/100).`, 'customer', r.customerId)),
  };
}

function forecastExtras(p: ForecastPoint): string {
  const extras: string[] = [];
  if (p.commercialTotal) {
    extras.push(
      `visão comercial ${brl(p.commercialTotal)}${p.contractedRecurring ? ` = contratos ativos ${brl(p.contractedRecurring)}` : ''}${p.pipelineWeighted ? ` + pipeline ponderado ${brl(p.pipelineWeighted)}` : ''}`,
    );
  }
  if (p.scheduledBilling) extras.push(`faturamento já agendado ${brl(p.scheduledBilling)}`);
  return extras.length ? ` (${extras.join('; ')})` : '';
}

function renderForecast(o: ToolOutput<ForecastResult>): Rendered {
  const { history, points, method } = o.result;
  if (!points.length) return { answer: 'Histórico insuficiente para projetar a receita.', findings: [], data: {}, suggestedActions: [] };
  const last = history.at(-1);
  const lines = points.map((p) => `- ${competenceLabel(p.competence)}: ${brl(p.revenue)}${forecastExtras(p)}`);
  const first = points[0];
  const change = last && last.revenue.gt(0) ? first.revenue.minus(last.revenue).div(last.revenue).times(100) : null;
  const basis =
    `Método (${method}): tendência linear (mínimos quadrados) sobre a receita dos últimos ${Math.min(6, history.length)} meses fechados do energy-trading-service. Não considera sazonalidade, contratos novos ou encerrados, reajustes de preço nem inadimplência; use como ordem de grandeza.` +
    (points.some((p) => p.commercialTotal) ? ' A visão comercial vem do commercial-service: receita recorrente de contratos de venda ativos mais oportunidades abertas ponderadas pela probabilidade do estágio.' : '') +
    (points.some((p) => p.scheduledBilling) ? ' O faturamento agendado vem do cronograma de cobrança do financial-service e reflete apenas contratos já ativos.' : '');
  return {
    answer: `Projeção de receita:\n${lines.join('\n')}\n${last ? `Último mês fechado (${competenceLabel(last.competence)}): ${brl(last.revenue)}${change ? `; a projeção para o próximo mês representa ${change.isNegative() ? '' : '+'}${pct(change)}` : ''}.` : ''}\n${basis}`,
    findings: change && change.lt(-3) ? [{ title: 'Tendência de queda da receita', detail: `Projeção ${pct(change)} em relação ao último mês fechado.`, severity: 'MEDIUM' }] : [],
    data: {
      series: [
        { name: 'historyRevenueBrl', points: history.map((h) => ({ x: h.competence, y: h.revenue.toFixed(2) })) },
        { name: 'forecastRevenueBrl', points: points.map((p) => ({ x: p.competence, y: p.revenue.toFixed(2) })) },
        ...(points.some((p) => p.commercialTotal)
          ? [{ name: 'commercialForecastBrl', points: points.filter((p) => p.commercialTotal).map((p) => ({ x: p.competence, y: p.commercialTotal!.toFixed(2) })) }]
          : []),
        ...(points.some((p) => p.scheduledBilling)
          ? [{ name: 'scheduledBillingBrl', points: points.filter((p) => p.scheduledBilling).map((p) => ({ x: p.competence, y: p.scheduledBilling!.toFixed(2) })) }]
          : []),
      ],
      method,
    },
    suggestedActions: [],
  };
}

function renderKnowledge(o: ToolOutput<{ hits: KnowledgeHit[] }>): Rendered {
  const hits = o.result.hits;
  if (!hits.length) {
    return { answer: 'Não encontrei esse tema na documentação de regras de negócio do projeto. Reformule citando a métrica ou regra (ex.: "como é calculado o health score?").', findings: [], data: {}, suggestedActions: [] };
  }
  const best = hits[0];
  const others = hits.slice(1).map((h) => `${h.file} › ${h.heading}`);
  return {
    answer: `Segundo a documentação do projeto (${best.file} › ${best.heading}):\n\n${best.excerpt}${others.length ? `\n\nVeja também: ${others.join('; ')}.` : ''}`,
    findings: [],
    data: { citations: hits.map((h) => ({ file: h.file, heading: h.heading, score: h.score })) },
    suggestedActions: [],
  };
}

export const RENDERERS: Partial<Record<ToolName, (o: ToolOutput<any>) => Rendered>> = {
  get_financial_risk: renderFinancialRisk,
  get_invoices_needing_attention: renderInvoices,
  get_revenue_variance: renderRevenue,
  get_contract_profitability: renderProfitability,
  get_volume_overrun_risk: renderOverrun,
  get_consumption_anomalies: renderAnomalies,
  get_pipeline_priorities: renderPipeline,
  get_churn_risk: renderChurn,
  get_revenue_forecast: renderForecast,
  search_knowledge_base: renderKnowledge,
};

const SUMMARY_TITLES: Partial<Record<ToolName, string>> = {
  get_revenue_variance: 'Receita',
  get_invoices_needing_attention: 'Cobrança',
  get_financial_risk: 'Risco de crédito',
  get_volume_overrun_risk: 'Volume contratado',
  get_contract_profitability: 'Rentabilidade',
  get_pipeline_priorities: 'Pipeline comercial',
  get_churn_risk: 'Retenção',
};

/** Executive summary: first sentence/lines of each section the caller is allowed to see. */
export function renderSummary(outputs: Outputs, skipped: string[], failed: string[]): Rendered {
  const sections: string[] = [];
  const findings: Finding[] = [];
  const actions: SuggestedActionProposal[] = [];
  const data: AnswerData = { sections: {} as Record<string, unknown> };
  for (const [tool, out] of outputs) {
    const r = RENDERERS[tool]?.(out);
    if (!r) continue;
    const lines = r.answer.split('\n');
    const head = lines.slice(0, Math.min(lines.length, 3)).join('\n');
    sections.push(`**${SUMMARY_TITLES[tool] ?? tool}** — ${head}`);
    findings.push(...r.findings.filter((f) => f.severity === 'CRITICAL' || f.severity === 'HIGH').slice(0, 2));
    actions.push(...r.suggestedActions.slice(0, 1));
    (data.sections as Record<string, unknown>)[tool] = r.data.table ?? r.data.series ?? null;
  }
  const notes = [
    ...(skipped.length ? [`Seções omitidas por perfil de acesso: ${skipped.join(', ')}.`] : []),
    ...(failed.length ? [`Seções indisponíveis no momento: ${failed.join(', ')}.`] : []),
  ];
  return {
    answer: sections.length ? `Resumo executivo do dia:\n\n${sections.join('\n\n')}${notes.length ? `\n\n${notes.join(' ')}` : ''}` : `Nenhuma seção do resumo está disponível. ${notes.join(' ')}`,
    findings: findings.slice(0, 8),
    data,
    suggestedActions: actions.slice(0, 4),
  };
}

export function emptyRendered(answer: string): Rendered {
  return { answer, findings: [], data: {}, suggestedActions: [] };
}

export const ZERO_DEC = ZERO;
export type { Intent };
