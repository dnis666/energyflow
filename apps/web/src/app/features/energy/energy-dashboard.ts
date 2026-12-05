import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { ContractResultLine, DashboardMonth, DeviationLine, EnergyApi, ExpiringLine, PldPoint, PositionLine, SettlementPoint } from '../../core/api/energy.api';
import { axisMoney, axisNumber, axisTooltip, valueEnergy, valueMoney, valuePercent } from '../../core/format/chart-format';
import { formatCompetence, formatDecimal, formatEnergy, formatMoney, formatMoneyCompact, formatPercent, toChartNumber } from '../../core/format/format';
import { ThemeService } from '../../core/theme/theme.service';
import { Column } from '../../shared/ui/data-table';
import { defaultCompetenceRange } from '../../shared/ui/page-header';
import { SHARED } from '../../shared/shared';
import { CONTRACT_TYPE_LABEL, SUBMARKET_LABEL } from './labels';

@Component({
  selector: 'ef-energy-dashboard',
  imports: [...SHARED],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './energy-dashboard.html',
  styles: `
    .tabs-panel .ef-tabs { margin: 0; padding: 0 var(--ef-space-3); }
    .meta { font-size: var(--ef-text-sm); }
  `,
})
export class EnergyDashboardPage {
  private readonly api = inject(EnergyApi);
  private readonly theme = inject(ThemeService);
  private readonly router = inject(Router);

  protected readonly range = signal(defaultCompetenceRange(12));
  protected readonly resultTab = signal<'top' | 'bottom'>('top');

  protected readonly dashboard = rxResource({ params: () => this.range(), stream: ({ params }) => this.api.dashboard(params) });
  protected readonly pld = rxResource({ params: () => this.range(), stream: ({ params }) => this.api.pld(params) });
  protected readonly settlements = rxResource({ params: () => this.range(), stream: ({ params }) => this.api.settlements(params) });

  protected readonly reloadDashboard = () => this.dashboard.reload();
  protected readonly reloadPld = () => this.pld.reload();
  protected readonly never = () => false;

  protected readonly data = computed(() => (this.dashboard.hasValue() ? (this.dashboard.value() ?? null) : null));
  protected readonly last = computed<DashboardMonth | null>(() => {
    const m = this.data()?.months ?? [];
    return m.length ? m[m.length - 1] : null;
  });
  protected readonly prev = computed<DashboardMonth | null>(() => {
    const m = this.data()?.months ?? [];
    return m.length > 1 ? m[m.length - 2] : null;
  });
  protected readonly lastLabel = computed(() => (this.last() ? formatCompetence(this.last()!.competence) : ''));

  protected readonly fmtMoney = formatMoney;
  protected readonly fmtMoneyCompact = formatMoneyCompact;
  protected readonly fmtEnergy = formatEnergy;
  protected readonly fmtPct = (v: string | null | undefined) => formatPercent(v);
  protected readonly fmtInt = (v: number | string | null | undefined) => formatDecimal(v, 0);

  protected readonly positionColumns: Column<PositionLine>[] = [
    { key: 'submarket', header: 'Submercado', type: 'strong', value: (r) => SUBMARKET_LABEL[r.submarket] ?? r.submarket },
    { key: 'purchasedMwh', header: 'Comprado', type: 'energy' },
    { key: 'soldMwh', header: 'Vendido', type: 'energy' },
    { key: 'netMwh', header: 'Líquido', type: 'energy', tone: (r) => (r.netMwh.startsWith('-') ? 'negative' : 'positive') },
    { key: 'exposureBrl', header: 'Exposição (PLD)', type: 'money', tone: (r) => (r.exposureBrl.startsWith('-') ? 'negative' : null) },
  ];

  protected readonly expiringColumns: Column<ExpiringLine>[] = [
    { key: 'code', header: 'Contrato', type: 'mono', sub: (r) => CONTRACT_TYPE_LABEL[r.type] ?? r.type },
    { key: 'counterpartyName', header: 'Contraparte', type: 'strong' },
    { key: 'endDate', header: 'Término', type: 'date' },
    { key: 'daysToExpire', header: 'Dias', type: 'integer', tone: (r) => (r.daysToExpire <= 30 ? 'negative' : r.daysToExpire <= 60 ? 'warning' : null) },
    { key: 'monthlyVolumeMwh', header: 'Volume mensal', type: 'energy', hideBelow: 'lg' },
    { key: 'renewal', header: 'Renovação', value: (r) => (r.renewalCreated ? 'Criada' : 'Pendente'), tone: (r) => (r.renewalCreated ? 'positive' : 'warning') },
  ];

  protected readonly deviationColumns: Column<DeviationLine>[] = [
    { key: 'counterpartyName', header: 'Cliente', type: 'strong', sub: (r) => r.code },
    { key: 'competence', header: 'Competência', type: 'competence' },
    { key: 'contractedMwh', header: 'Contratado', type: 'energy', hideBelow: 'lg' },
    { key: 'consumedMwh', header: 'Consumido', type: 'energy' },
    { key: 'deviationPct', header: 'Desvio', type: 'percent', tone: (r) => (r.deviationPct.startsWith('-') ? 'info' : 'warning') },
    { key: 'settlementCostBrl', header: 'Custo MCP', type: 'money' },
  ];

  protected readonly resultColumns: Column<ContractResultLine>[] = [
    { key: 'code', header: 'Contrato', type: 'mono' },
    { key: 'counterpartyName', header: 'Cliente', type: 'strong', sub: (r) => SUBMARKET_LABEL[r.submarket] ?? r.submarket },
    { key: 'billableMwh', header: 'Faturável', type: 'energy' },
    { key: 'revenueBrl', header: 'Receita', type: 'money' },
    { key: 'costBrl', header: 'Custo', type: 'money', hideBelow: 'lg' },
    { key: 'marginBrl', header: 'Margem', type: 'money', tone: (r) => (r.marginBrl.startsWith('-') ? 'negative' : null) },
    { key: 'marginPct', header: 'Margem %', type: 'percent', tone: (r) => (r.marginPct.startsWith('-') ? 'negative' : null) },
  ];

  protected readonly settlementColumns: Column<SettlementPoint>[] = [
    { key: 'competence', header: 'Competência', type: 'competence' },
    { key: 'submarket', header: 'Submercado', value: (r) => SUBMARKET_LABEL[r.submarket] ?? r.submarket },
    { key: 'purchasedMwh', header: 'Comprado', type: 'energy' },
    { key: 'soldMwh', header: 'Vendido', type: 'energy' },
    { key: 'netPositionMwh', header: 'Posição líquida', type: 'energy', tone: (r) => (r.netPositionMwh.startsWith('-') ? 'negative' : null) },
    { key: 'pldBrlMwh', header: 'PLD (R$/MWh)', type: 'money' },
    { key: 'amountBrl', header: 'Valor', type: 'money' },
    { key: 'direction', header: 'Natureza', type: 'status' },
  ];

  protected readonly balanceChart = computed(() => {
    const rows = this.data()?.months;
    if (!rows) return null;
    const p = this.theme.chart();
    return {
      tooltip: { formatter: axisTooltip({}, valueEnergy) },
      legend: { data: ['Comprado', 'Vendido (contratado)', 'Consumido', 'Posição líquida'] },
      xAxis: { data: rows.map((r) => formatCompetence(r.competence)) },
      yAxis: { type: 'value', axisLabel: { formatter: axisNumber } },
      series: [
        { name: 'Comprado', type: 'bar', barMaxWidth: 12, itemStyle: { color: p.categorical[0] }, data: rows.map((r) => toChartNumber(r.purchasedMwh)) },
        { name: 'Vendido (contratado)', type: 'bar', barMaxWidth: 12, itemStyle: { color: p.categorical[3] }, data: rows.map((r) => toChartNumber(r.contractedSoldMwh)) },
        { name: 'Consumido', type: 'line', symbol: 'circle', symbolSize: 4, lineStyle: { width: 2, color: p.consumed }, itemStyle: { color: p.consumed }, data: rows.map((r) => toChartNumber(r.consumedMwh)) },
        { name: 'Posição líquida', type: 'line', symbol: 'none', lineStyle: { width: 1.5, type: 'dashed', color: p.negative }, itemStyle: { color: p.negative }, data: rows.map((r) => toChartNumber(r.netPositionMwh)) },
      ],
    };
  });

  protected readonly resultChart = computed(() => {
    const rows = this.data()?.months;
    if (!rows) return null;
    const p = this.theme.chart();
    return {
      tooltip: { formatter: axisTooltip({ 'Margem %': valuePercent }, valueMoney) },
      legend: { data: ['Receita', 'Custo de aquisição', 'Margem %'] },
      xAxis: { data: rows.map((r) => formatCompetence(r.competence)) },
      yAxis: [
        { type: 'value', axisLabel: { formatter: axisMoney } },
        { type: 'value', axisLabel: { formatter: (v: number) => `${v}%` }, splitLine: { show: false } },
      ],
      series: [
        { name: 'Receita', type: 'bar', barMaxWidth: 12, itemStyle: { color: p.categorical[0] }, data: rows.map((r) => toChartNumber(r.revenueBrl)) },
        { name: 'Custo de aquisição', type: 'bar', barMaxWidth: 12, itemStyle: { color: p.projected }, data: rows.map((r) => toChartNumber(r.acquisitionCostBrl)) },
        { name: 'Margem %', type: 'line', yAxisIndex: 1, symbol: 'circle', symbolSize: 4, lineStyle: { width: 2, color: p.positive }, itemStyle: { color: p.positive }, data: rows.map((r) => toChartNumber(r.grossMarginPct)) },
      ],
    };
  });

  protected readonly pldChart = computed(() => {
    if (!this.pld.hasValue()) return null;
    const rows: PldPoint[] = this.pld.value() ?? [];
    const comps = [...new Set(rows.map((r) => r.competence))].sort();
    const subs = ['SE', 'S', 'NE', 'N'].filter((s) => rows.some((r) => r.submarket === s));
    return {
      tooltip: { formatter: axisTooltip({}, valueMoney) },
      legend: { data: subs.map((s) => SUBMARKET_LABEL[s]) },
      xAxis: { data: comps.map((c) => formatCompetence(c)), boundaryGap: false },
      yAxis: { type: 'value', axisLabel: { formatter: axisMoney } },
      series: subs.map((s) => ({
        name: SUBMARKET_LABEL[s],
        type: 'line',
        showSymbol: false,
        lineStyle: { width: 1.75 },
        data: comps.map((c) => toChartNumber(rows.find((r) => r.submarket === s && r.competence === c)?.priceBrlMwh)),
      })),
    };
  });

  openContract(id: string): void {
    this.router.navigate(['/energia/contratos', id]);
  }
}
