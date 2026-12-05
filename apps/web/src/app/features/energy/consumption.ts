import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { map } from 'rxjs';
import { AnomalyView, DeviationLine, EnergyApi, OverconsumptionRisk, asPage } from '../../core/api/energy.api';
import { axisNumber, axisTooltip, valueEnergy } from '../../core/format/chart-format';
import { formatCompetence, formatDecimal, formatEnergy, formatMoney, formatMoneyCompact, toChartNumber } from '../../core/format/format';
import { ThemeService } from '../../core/theme/theme.service';
import { Column } from '../../shared/ui/data-table';
import { defaultCompetenceRange } from '../../shared/ui/page-header';
import { SHARED } from '../../shared/shared';

@Component({
  selector: 'ef-consumption',
  imports: [...SHARED],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ef-page-header title="Consumo de energia" eyebrow="Energia" subtitle="Volume contratado versus medido (SCDE simulado), desvios de banda, anomalias e risco de sobreconsumo">
      <ef-competence-range header-filters [(value)]="range" />
    </ef-page-header>

    <div class="ef-stack">
      <ef-async [ref]="dashboard" skeleton="kpis" [rows]="5" [isEmpty]="never">
        <ng-template [efReady]="dashboard" let-d>
          <div class="ef-kpi-row">
            <ef-kpi label="Medições no período" [value]="int(d.deviations.measurements)" />
            <ef-kpi label="Acima da banda" [value]="int(d.deviations.aboveBand)" [hint]="mwh(d.deviations.aboveBandMwh)" [tone]="d.deviations.aboveBand > 0 ? 'warning' : 'neutral'" />
            <ef-kpi label="Abaixo da banda" [value]="int(d.deviations.belowBand)" [hint]="mwh(d.deviations.belowBandMwh)" />
            <ef-kpi label="Desvio líquido" [value]="mwh(d.deviations.netDeviationMwh)" />
            <ef-kpi label="Custo de liquidação" [value]="moneyC(d.deviations.settlementCostBrl)" [exact]="money(d.deviations.settlementCostBrl)" hint="Exposição ao PLD (simulado)" />
          </div>
        </ng-template>
      </ef-async>

      <ef-chart-panel
        title="Contratado vs. consumido"
        subtitle="Carteira de venda, MWh por competência"
        [options]="volumeChart()"
        [loading]="dashboard.isLoading() && !dashboard.hasValue()"
        [error]="dashboard.error()"
        [retry]="reloadDashboard"
        [compactError]="true"
        [empty]="!!months() && !months()!.length"
        [height]="300"
      />

      <section class="ef-panel">
        <header class="ef-panel__header">
          <div>
            <h2 class="ef-panel__title">Desvios fora da banda de flexibilidade</h2>
            <p class="ef-panel__subtitle">Maiores desvios do período, com custo de liquidação no MCP</p>
          </div>
        </header>
        @if (dashboard.error()) {
          <div class="ef-panel__body"><ef-error-state [error]="dashboard.error()" [compact]="true" /></div>
        } @else {
          <ef-data-table
            [rows]="dashboard.hasValue() ? (dashboard.value()?.deviations?.top ?? []) : null"
            [columns]="deviationColumns"
            [clickable]="true"
            (rowClick)="open($event.contractId)"
            caption="Desvios de consumo"
            trackBy="_"
            emptyTitle="Nenhum desvio fora da banda"
            [emptyMessage]="null"
          />
        }
      </section>

      <div class="ef-grid-2">
        <section class="ef-panel">
          <header class="ef-panel__header">
            <div>
              <h2 class="ef-panel__title">Anomalias de medição</h2>
              <p class="ef-panel__subtitle">Z-score do consumo em relação ao histórico do próprio contrato</p>
            </div>
          </header>
          <ef-data-table [ref]="anomalies" [columns]="anomalyColumns" [paginated]="false" maxHeight="420px" [clickable]="true" (rowClick)="open($event.contractId)" caption="Anomalias de medição" trackBy="_" emptyTitle="Nenhuma anomalia no período" [emptyMessage]="null" />
        </section>
        <section class="ef-panel">
          <header class="ef-panel__header">
            <div>
              <h2 class="ef-panel__title">Risco de sobreconsumo</h2>
              <p class="ef-panel__subtitle">Tendência projeta consumo acima do limite no próximo mês</p>
            </div>
          </header>
          <ef-data-table [ref]="risk" [columns]="riskColumns" [paginated]="false" maxHeight="420px" [clickable]="true" (rowClick)="open($event.contractId)" caption="Risco de sobreconsumo" trackBy="contractId" emptyTitle="Nenhum contrato em risco" [emptyMessage]="null" />
        </section>
      </div>
    </div>
  `,
})
export class ConsumptionPage {
  private readonly api = inject(EnergyApi);
  private readonly theme = inject(ThemeService);
  private readonly router = inject(Router);

  protected readonly range = signal(defaultCompetenceRange(12));
  protected readonly dashboard = rxResource({ params: () => this.range(), stream: ({ params }) => this.api.dashboard(params) });
  protected readonly anomalies = rxResource({ params: () => this.range(), stream: ({ params }) => this.api.anomalies(params).pipe(map(asPage)) });
  protected readonly risk = rxResource({ stream: () => this.api.overconsumptionRisk().pipe(map(asPage)) });

  protected readonly months = computed(() => (this.dashboard.hasValue() ? (this.dashboard.value()?.months ?? null) : null));
  protected readonly reloadDashboard = () => this.dashboard.reload();
  protected readonly never = () => false;
  protected readonly int = (v: number | string) => formatDecimal(v, 0);
  protected readonly mwh = (v: string) => formatEnergy(v);
  protected readonly money = formatMoney;
  protected readonly moneyC = formatMoneyCompact;

  protected readonly deviationColumns: Column<DeviationLine>[] = [
    { key: 'counterpartyName', header: 'Cliente', type: 'strong', sub: (r) => r.code },
    { key: 'competence', header: 'Competência', type: 'competence' },
    { key: 'contractedMwh', header: 'Contratado', type: 'energy' },
    { key: 'consumedMwh', header: 'Consumido', type: 'energy' },
    { key: 'deviationMwh', header: 'Desvio', type: 'energy', tone: (r) => (r.deviationMwh.startsWith('-') ? 'info' : 'warning') },
    { key: 'deviationPct', header: 'Desvio %', type: 'percent', tone: (r) => (r.deviationPct.startsWith('-') ? 'info' : 'warning') },
    { key: 'outsideBandMwh', header: 'Fora da banda', type: 'energy' },
    { key: 'settlementCostBrl', header: 'Custo MCP', type: 'money' },
  ];

  protected readonly anomalyColumns: Column<AnomalyView>[] = [
    { key: 'customerName', header: 'Cliente', type: 'strong', sub: (r) => r.code },
    { key: 'competence', header: 'Competência', type: 'competence' },
    { key: 'contractedMwh', header: 'Contratado', type: 'energy', hideBelow: 'lg' },
    { key: 'consumedMwh', header: 'Medido', type: 'energy' },
    { key: 'zScore', header: 'Z-score', type: 'decimal', tone: () => 'warning' },
  ];

  protected readonly riskColumns: Column<OverconsumptionRisk>[] = [
    { key: 'customerName', header: 'Cliente', type: 'strong', sub: (r) => r.code },
    { key: 'upperLimitMwh', header: 'Limite', type: 'energy' },
    { key: 'projectedMwh', header: 'Projetado', type: 'energy', tone: () => 'warning' },
    { key: 'projectedPctOfContracted', header: '% contratado', type: 'percent' },
    { key: 'trendMwhPerMonth', header: 'Tendência/mês', type: 'energy', hideBelow: 'lg' },
  ];

  protected readonly volumeChart = computed(() => {
    const rows = this.months();
    if (!rows) return null;
    const p = this.theme.chart();
    return {
      tooltip: { formatter: axisTooltip({}, valueEnergy) },
      legend: { data: ['Consumido', 'Faturável', 'Contratado'] },
      xAxis: { data: rows.map((r) => formatCompetence(r.competence)) },
      yAxis: { type: 'value', axisLabel: { formatter: axisNumber } },
      series: [
        { name: 'Consumido', type: 'bar', barMaxWidth: 18, itemStyle: { color: p.consumed }, data: rows.map((r) => toChartNumber(r.consumedMwh)) },
        { name: 'Faturável', type: 'bar', barMaxWidth: 18, itemStyle: { color: p.categorical[3] }, data: rows.map((r) => toChartNumber(r.billableMwh)) },
        {
          name: 'Contratado',
          type: 'line',
          step: 'middle',
          symbol: 'none',
          lineStyle: { width: 2, type: 'dashed', color: p.categorical[0] },
          itemStyle: { color: p.categorical[0] },
          data: rows.map((r) => toChartNumber(r.contractedSoldMwh)),
        },
      ],
    };
  });

  open(id: string): void {
    this.router.navigate(['/energia/contratos', id]);
  }
}
