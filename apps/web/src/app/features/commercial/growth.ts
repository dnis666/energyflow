import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { CommercialApi, PipelineConversion, SalesRep } from '../../core/api/commercial.api';
import { axisMoney, axisTooltip, valueMoney } from '../../core/format/chart-format';
import { formatCompetence, formatDecimal, formatMoney, formatMoneyCompact, formatPercent, toChartNumber } from '../../core/format/format';
import { ThemeService } from '../../core/theme/theme.service';
import { Column } from '../../shared/ui/data-table';
import { defaultCompetenceRange } from '../../shared/ui/page-header';
import { SHARED } from '../../shared/shared';
import { STAGE_LABEL } from './labels';
import { competencePeriod } from './period';

type FunnelRow = PipelineConversion['funnel'][number];

@Component({
  selector: 'ef-growth',
  imports: [...SHARED],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ef-page-header title="Growth" eyebrow="Comercial" subtitle="Conversão, eficiência comercial, retenção e previsão de receita">
      <ef-competence-range header-filters [(value)]="range" />
    </ef-page-header>

    <div class="ef-stack">
      <ef-async [ref]="metrics" skeleton="kpis" [rows]="8" [isEmpty]="never">
        <ng-template [efReady]="metrics" let-m>
          <div class="ef-kpi-row">
            <ef-kpi label="Conversão de leads" [value]="ratio(m.leadConversion.conversionRate)" [hint]="int(m.leadConversion.converted) + ' de ' + int(m.leadConversion.leads) + ' leads convertidos'" />
            <ef-kpi label="Qualificação" [value]="ratio(m.leadConversion.qualificationRate)" [hint]="int(m.leadConversion.qualified) + ' leads qualificados'" />
            <ef-kpi label="Win rate" [value]="ratio(m.winRate.winRate)" [hint]="int(m.winRate.won) + ' ganhas · ' + int(m.winRate.lost) + ' perdidas'" />
            <ef-kpi label="Ciclo de vendas" [value]="days(m.salesCycle.averageDays)" [hint]="'Mediana ' + days(m.salesCycle.medianDays) + ' · ' + int(m.salesCycle.deals) + ' contratos'" />
          </div>
          <div class="ef-kpi-row second">
            <ef-kpi label="CAC" [value]="m.cac.cacBrl ? moneyC(m.cac.cacBrl) : '—'" [exact]="m.cac.cacBrl ? money(m.cac.cacBrl) : null" [hint]="int(m.cac.newCustomers) + ' novos clientes · marketing ' + moneyC(m.cac.marketingSpendBrl)" />
            <ef-kpi label="LTV" [value]="m.ltv.ltvBrl ? moneyC(m.ltv.ltvBrl) : '—'" [exact]="m.ltv.ltvBrl ? money(m.ltv.ltvBrl) : null" [hint]="'LTV/CAC ' + dec(m.ltv.ltvToCac) + 'x · margem ' + ratio(m.ltv.grossMargin)" />
            <ef-kpi label="Churn no período" [value]="ratio(m.churn.churnRate)" [hint]="int(m.churn.churned) + ' de ' + int(m.churn.activeAtStart) + ' clientes · ' + ratio(m.churn.monthlyChurnRate, 2) + '/mês'" [tone]="m.churn.churned > 0 ? 'warning' : 'neutral'" />
            <ef-kpi label="NRR" [value]="ratio(m.revenueRetention.nrr)" [hint]="'GRR ' + ratio(m.revenueRetention.grr) + ' · ' + comp(m.revenueRetention.startCompetence) + ' → ' + comp(m.revenueRetention.endCompetence)" />
          </div>
        </ng-template>
      </ef-async>

      <div class="ef-grid-2">
        <ef-chart-panel
          title="Previsão de receita"
          [subtitle]="forecastSubtitle()"
          [options]="forecastChart()"
          [loading]="forecast.isLoading() && !forecast.hasValue()"
          [error]="forecast.error()"
          [retry]="reloadForecast"
          [compactError]="true"
          [empty]="forecast.hasValue() && !forecast.value()?.months?.length"
          [height]="300"
        />
        <ef-chart-panel
          title="Pipeline por etapa"
          subtitle="Valor estimado e ponderado das oportunidades abertas"
          [options]="pipelineChart()"
          [loading]="metrics.isLoading() && !metrics.hasValue()"
          [error]="metrics.error()"
          [retry]="reloadMetrics"
          [compactError]="true"
          [height]="300"
        />
      </div>

      <div class="ef-grid-2">
        <section class="ef-panel">
          <header class="ef-panel__header">
            <div>
              <h2 class="ef-panel__title">Funil de conversão</h2>
              <p class="ef-panel__subtitle">Oportunidades criadas no período que alcançaram cada etapa</p>
            </div>
            @if (conversion.hasValue()) {
              <span class="ef-muted small">Win rate da coorte {{ conversion.value()?.winRatePct ?? null | pct: 'percent' : 1 }}</span>
            }
          </header>
          @if (conversion.error()) {
            <div class="ef-panel__body"><ef-error-state [error]="conversion.error()" [compact]="true" (retry)="conversion.reload()" /></div>
          } @else {
            <ef-data-table
              [rows]="conversion.hasValue() ? (conversion.value()?.funnel ?? []) : null"
              [columns]="funnelColumns"
              [paginated]="false"
              trackBy="stage"
              caption="Funil de conversão"
              emptyTitle="Nenhuma oportunidade no período"
              [emptyMessage]="null"
            />
          }
        </section>
        <section class="ef-panel">
          <header class="ef-panel__header">
            <div>
              <h2 class="ef-panel__title">Carteira por vendedor</h2>
              <p class="ef-panel__subtitle">Leads e oportunidades em aberto por responsável</p>
            </div>
          </header>
          @if (reps.error()) {
            <div class="ef-panel__body"><ef-error-state [error]="reps.error()" [compact]="true" (retry)="reps.reload()" /></div>
          } @else {
            <ef-data-table
              [rows]="reps.hasValue() ? (reps.value() ?? []) : null"
              [columns]="repColumns"
              [paginated]="false"
              maxHeight="420px"
              caption="Carteira por vendedor"
              emptyTitle="Nenhum vendedor cadastrado"
              [emptyMessage]="null"
            />
          }
        </section>
      </div>
    </div>
  `,
  styles: `
    .second { margin-top: var(--ef-space-3); }
    .small { font-size: var(--ef-text-sm); }
  `,
})
export class GrowthPage {
  private readonly api = inject(CommercialApi);
  private readonly theme = inject(ThemeService);

  protected readonly range = signal(defaultCompetenceRange(12));
  private readonly period = computed(() => competencePeriod(this.range()));

  protected readonly metrics = rxResource({ params: () => this.period(), stream: ({ params }) => this.api.growthMetrics(params) });
  protected readonly conversion = rxResource({ params: () => this.period(), stream: ({ params }) => this.api.conversion(params) });
  protected readonly forecast = rxResource({ stream: () => this.api.revenueForecast(12) });
  protected readonly reps = rxResource({ stream: () => this.api.salesReps() });

  protected readonly reloadMetrics = () => this.metrics.reload();
  protected readonly reloadForecast = () => this.forecast.reload();
  protected readonly never = () => false;
  protected readonly int = (v: number) => formatDecimal(v, 0);
  protected readonly dec = (v: string | null) => (v == null ? '—' : formatDecimal(v, 2));
  protected readonly ratio = (v: string | null, decimals = 1) => formatPercent(v, { scale: 'ratio', decimals });
  protected readonly days = (v: number | null) => (v == null ? '—' : `${formatDecimal(v, 1)} dias`);
  protected readonly comp = (v: string) => formatCompetence(v);
  protected readonly money = formatMoney;
  protected readonly moneyC = formatMoneyCompact;

  protected readonly forecastSubtitle = computed(() => {
    const f = this.forecast.hasValue() ? this.forecast.value() : undefined;
    return f ? `Próximos 12 meses · total ${formatMoneyCompact(f.totalBrl)} (recorrente + pipeline ponderado)` : 'Próximos 12 meses: contratos ativos + pipeline ponderado';
  });

  protected readonly forecastChart = computed(() => {
    if (!this.forecast.hasValue()) return null;
    const rows = this.forecast.value()?.months ?? [];
    const p = this.theme.chart();
    return {
      tooltip: { formatter: axisTooltip({}, valueMoney) },
      legend: { data: ['Recorrente contratada', 'Pipeline ponderado'] },
      xAxis: { data: rows.map((r) => formatCompetence(r.competence)) },
      yAxis: { type: 'value', axisLabel: { formatter: axisMoney } },
      series: [
        { name: 'Recorrente contratada', type: 'bar', stack: 'rev', barMaxWidth: 22, itemStyle: { color: p.categorical[0] }, data: rows.map((r) => toChartNumber(r.recurringBrl)) },
        { name: 'Pipeline ponderado', type: 'bar', stack: 'rev', barMaxWidth: 22, itemStyle: { color: p.categorical[2] }, data: rows.map((r) => toChartNumber(r.pipelineWeightedBrl)) },
      ],
    };
  });

  protected readonly pipelineChart = computed(() => {
    if (!this.metrics.hasValue()) return null;
    const rows = (this.metrics.value()?.pipeline.byStage ?? []).filter((s) => s.stage !== 'CONTRACT_SIGNED' && s.stage !== 'LOST');
    const p = this.theme.chart();
    return {
      tooltip: { formatter: axisTooltip({}, valueMoney) },
      legend: { data: ['Valor estimado', 'Valor ponderado'] },
      xAxis: { data: rows.map((r) => STAGE_LABEL[r.stage] ?? r.stage), axisLabel: { interval: 0, fontSize: 10 } },
      yAxis: { type: 'value', axisLabel: { formatter: axisMoney } },
      series: [
        { name: 'Valor estimado', type: 'bar', barMaxWidth: 22, itemStyle: { color: p.categorical[1] }, data: rows.map((r) => toChartNumber(r.unweightedBrl)) },
        { name: 'Valor ponderado', type: 'bar', barMaxWidth: 22, itemStyle: { color: p.categorical[0] }, data: rows.map((r) => toChartNumber(r.weightedBrl)) },
      ],
    };
  });

  protected readonly funnelColumns: Column<FunnelRow>[] = [
    { key: 'stage', header: 'Etapa', type: 'strong', value: (r) => STAGE_LABEL[r.stage] ?? r.stage },
    { key: 'reached', header: 'Alcançaram', type: 'integer' },
    { key: 'conversionToNextPct', header: 'Conversão p/ próxima', type: 'percent' },
    { key: 'averageDaysInStage', header: 'Dias na etapa (média)', type: 'decimal' },
  ];

  protected readonly repColumns: Column<SalesRep>[] = [
    { key: 'name', header: 'Vendedor', type: 'strong', sub: (r) => (r.role === 'SALES_MANAGER' ? 'Gerente de vendas' : 'Representante') },
    { key: 'openLeads', header: 'Leads', type: 'integer' },
    { key: 'openOpportunities', header: 'Oport.', type: 'integer' },
    { key: 'pipelineValueBrl', header: 'Pipeline', type: 'money', hideBelow: 'lg' },
    { key: 'weightedPipelineValueBrl', header: 'Ponderado', type: 'money' },
  ];
}
