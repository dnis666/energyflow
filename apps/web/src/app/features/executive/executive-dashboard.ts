import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { of } from 'rxjs';
import { CommercialApi } from '../../core/api/commercial.api';
import { EnergyApi } from '../../core/api/energy.api';
import { FinancialApi } from '../../core/api/financial.api';
import { IntelligenceApi, Severity } from '../../core/api/intelligence.api';
import { AuthService } from '../../core/auth/auth.service';
import { axisMoney, axisPercent, axisTooltip, valueMoney, valuePercent } from '../../core/format/chart-format';
import {
  formatCompetence,
  formatDecimal,
  formatEnergy,
  formatMoney,
  formatMoneyCompact,
  formatPercent,
  toChartNumber,
} from '../../core/format/format';
import { ThemeService } from '../../core/theme/theme.service';
import { defaultCompetenceRange } from '../../shared/ui/page-header';
import { Tone } from '../../shared/ui/status-badge';
import { SHARED } from '../../shared/shared';
import { competencePeriod } from '../commercial/period';
import { INTENT_LABEL } from '../intelligence/answer-format';

const SEVERITY: Record<Severity, { label: string; tone: Tone; rank: number }> = {
  CRITICAL: { label: 'Crítico', tone: 'negative', rank: 0 },
  HIGH: { label: 'Alto', tone: 'negative', rank: 1 },
  MEDIUM: { label: 'Médio', tone: 'warning', rank: 2 },
  LOW: { label: 'Baixo', tone: 'info', rank: 3 },
  INFO: { label: 'Info', tone: 'neutral', rank: 4 },
};

@Component({
  selector: 'ef-executive-dashboard',
  imports: [...SHARED, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ef-page-header title="Visão executiva" eyebrow="Executivo" subtitle="Resultado da comercialização, posição financeira, crescimento comercial e alertas do assistente">
      <ef-competence-range header-filters [(value)]="range" />
    </ef-page-header>

    <div class="ef-stack">
      <section aria-labelledby="exec-energy">
        <h2 class="group" id="exec-energy">Comercialização de energia <span>· {{ lastLabel() }}</span></h2>
        <ef-async [ref]="energy" skeleton="kpis" [rows]="4" [isEmpty]="never">
          <ng-template [efReady]="energy" let-d>
            @if (d.months.length) {
              @let m = d.months[d.months.length - 1];
              <div class="ef-kpi-row">
                <ef-kpi label="Receita faturada" [value]="moneyC(m.revenueBrl)" [exact]="money(m.revenueBrl)" [hint]="comp(m.competence)" />
                <ef-kpi label="Margem bruta" [value]="moneyC(m.grossMarginBrl)" [exact]="money(m.grossMarginBrl)" [hint]="pct(m.grossMarginPct) + ' sobre a receita'" [tone]="m.grossMarginBrl.startsWith('-') ? 'negative' : 'neutral'" />
                <ef-kpi label="Energia faturável" [value]="mwh0(m.billableMwh)" [exact]="mwh(m.billableMwh)" [hint]="'Consumido ' + mwh(m.consumedMwh)" />
                <ef-kpi label="Posição líquida" [value]="mwh0(m.netPositionMwh)" [exact]="mwh(m.netPositionMwh)" hint="Compra − venda contratada" [tone]="m.netPositionMwh.startsWith('-') ? 'warning' : 'neutral'" />
                <ef-kpi label="Custo de liquidação" [value]="moneyC(m.settlementCostBrl)" [exact]="money(m.settlementCostBrl)" hint="Exposição ao PLD (simulado)" />
              </div>
            } @else {
              <ef-empty-state title="Sem competências no período" />
            }
          </ng-template>
        </ef-async>
      </section>

      <section aria-labelledby="exec-fin">
        <h2 class="group" id="exec-fin">Financeiro <span>· {{ rangeLabel() }}</span></h2>
        <ef-async [ref]="financial" skeleton="kpis" [rows]="6" [isEmpty]="never">
          <ng-template [efReady]="financial" let-f>
            <div class="ef-kpi-row">
              <ef-kpi label="Receita reconhecida" [value]="moneyC(f.kpis.revenueRecognized)" [exact]="money(f.kpis.revenueRecognized)" [hint]="'Recebido ' + moneyC(f.kpis.received)" />
              <ef-kpi label="Contas a receber" [value]="moneyC(f.kpis.arOutstanding)" [exact]="money(f.kpis.arOutstanding)" [hint]="'DSO ' + dec(f.kpis.dsoDays, 1) + ' dias'" />
              <ef-kpi label="Vencido" [value]="moneyC(f.kpis.overdueAmount)" [exact]="money(f.kpis.overdueAmount)" [hint]="int(f.kpis.overdueCount) + ' faturas'" [tone]="f.kpis.overdueCount > 0 ? 'warning' : 'neutral'" />
              <ef-kpi label="Inadimplência" [value]="pct(f.kpis.defaultRatePct)" hint="Vencido sobre faturado" />
              <ef-kpi label="Posição de caixa" [value]="moneyC(f.kpis.cashPosition)" [exact]="money(f.kpis.cashPosition)" [tone]="f.kpis.cashPosition.startsWith('-') ? 'negative' : 'neutral'" />
              <ef-kpi label="Resultado CCEE" [value]="moneyC(f.kpis.settlementResult)" [exact]="money(f.kpis.settlementResult)" hint="Liquidação simulada" [tone]="f.kpis.settlementResult.startsWith('-') ? 'negative' : 'positive'" />
            </div>
          </ng-template>
        </ef-async>
      </section>

      <section aria-labelledby="exec-growth">
        <h2 class="group" id="exec-growth">Crescimento comercial <span>· {{ rangeLabel() }}</span></h2>
        <ef-async [ref]="growth" skeleton="kpis" [rows]="4" [isEmpty]="never">
          <ng-template [efReady]="growth" let-g>
            <div class="ef-kpi-row">
              <ef-kpi label="Pipeline ponderado" [value]="moneyC(g.pipeline.weightedBrl)" [exact]="money(g.pipeline.weightedBrl)" [hint]="int(g.pipeline.openOpportunities) + ' oportunidades abertas'" />
              <ef-kpi label="Win rate" [value]="ratio(g.winRate.winRate)" [hint]="int(g.winRate.won) + ' ganhas · ' + int(g.winRate.lost) + ' perdidas'" />
              <ef-kpi label="Churn" [value]="ratio(g.churn.churnRate)" [hint]="int(g.churn.churned) + ' de ' + int(g.churn.activeAtStart) + ' clientes'" [tone]="g.churn.churned > 0 ? 'warning' : 'neutral'" />
              <ef-kpi label="NRR" [value]="ratio(g.revenueRetention.nrr)" [hint]="'GRR ' + ratio(g.revenueRetention.grr)" />
            </div>
          </ng-template>
        </ef-async>
      </section>

      <div class="ef-grid-2">
        <ef-chart-panel
          title="Receita e margem bruta"
          subtitle="Comercialização de energia por competência"
          [options]="revenueChart()"
          [loading]="energy.isLoading() && !energy.hasValue()"
          [error]="energy.error()"
          [retry]="reloadEnergy"
          [compactError]="true"
          [empty]="energy.hasValue() && !energy.value()?.months?.length"
          [height]="280"
        />
        <ef-chart-panel
          title="Faturado vs. recebido"
          subtitle="Financeiro por mês"
          [options]="cashChart()"
          [loading]="financial.isLoading() && !financial.hasValue()"
          [error]="financial.error()"
          [retry]="reloadFinancial"
          [compactError]="true"
          [empty]="financial.hasValue() && !financial.value()?.monthly?.length"
          [height]="280"
        />
      </div>

      @if (canSummary()) {
        <section class="ef-panel">
          <header class="ef-panel__header">
            <div>
              <h2 class="ef-panel__title">Alertas do assistente</h2>
              <p class="ef-panel__subtitle">Achados do resumo executivo diário, ordenados por severidade</p>
            </div>
            <a class="ef-btn ef-btn--ghost ef-btn--sm" routerLink="/inteligencia/relatorios">Ver resumo completo</a>
          </header>
          <div class="ef-panel__body">
            @if (summary.error()) {
              <ef-error-state [error]="summary.error()" [compact]="true" (retry)="summary.reload()" />
            } @else if (summary.isLoading() && !summary.hasValue()) {
              <ef-skeleton kind="list" [rows]="5" />
            } @else if (!findings().length) {
              <ef-empty-state title="Nenhum alerta no resumo de hoje" />
            } @else {
              <ul class="findings">
                @for (f of findings(); track $index) {
                  <li>
                    <ef-status-badge [label]="sev(f.severity).label" [tone]="sev(f.severity).tone" />
                    <div>
                      <p class="t">{{ f.title }}</p>
                      @if (f.detail) {
                        <p class="d">{{ f.detail }}</p>
                      }
                    </div>
                  </li>
                }
              </ul>
              <p class="src">
                {{ intent() }} · {{ sourceCount() }} consulta(s) aos serviços ·
                <a routerLink="/inteligencia/assistente">Perguntar ao assistente</a>
              </p>
            }
          </div>
        </section>
      }
    </div>
  `,
  styles: `
    .group { margin: 0 0 var(--ef-space-2); font-size: var(--ef-text-md); font-weight: var(--ef-weight-semibold); color: var(--ef-color-text-primary); }
    .group span { font-weight: var(--ef-weight-regular); color: var(--ef-color-text-muted); }
    .findings { list-style: none; margin: 0; padding: 0; }
    .findings li { display: flex; gap: var(--ef-space-3); align-items: flex-start; padding: var(--ef-space-2) 0; border-top: 1px solid var(--ef-color-border); }
    .findings li:first-child { border-top: 0; padding-top: 0; }
    .findings ef-status-badge { flex: none; min-width: 64px; justify-content: center; }
    .t { margin: 0; font-weight: var(--ef-weight-medium); color: var(--ef-color-text-primary); }
    .d { margin: 2px 0 0; font-size: var(--ef-text-sm); color: var(--ef-color-text-secondary); }
    .src { margin: var(--ef-space-3) 0 0; font-size: var(--ef-text-sm); color: var(--ef-color-text-muted); }
    .src a { color: var(--ef-color-accent); }
  `,
})
export class ExecutiveDashboard {
  private readonly energyApi = inject(EnergyApi);
  private readonly financialApi = inject(FinancialApi);
  private readonly commercialApi = inject(CommercialApi);
  private readonly intelligenceApi = inject(IntelligenceApi);
  private readonly auth = inject(AuthService);
  private readonly theme = inject(ThemeService);

  protected readonly range = signal(defaultCompetenceRange(12));
  protected readonly canSummary = computed(() => this.auth.can('aiSummary'));

  protected readonly energy = rxResource({ params: () => this.range(), stream: ({ params }) => this.energyApi.dashboard(params) });
  protected readonly financial = rxResource({ params: () => this.range(), stream: ({ params }) => this.financialApi.dashboard(params) });
  protected readonly growth = rxResource({ params: () => competencePeriod(this.range()), stream: ({ params }) => this.commercialApi.growthMetrics(params) });
  protected readonly summary = rxResource({
    params: () => this.canSummary(),
    stream: ({ params }) => (params ? this.intelligenceApi.dailySummary() : of(null)),
  });

  protected readonly reloadEnergy = () => this.energy.reload();
  protected readonly reloadFinancial = () => this.financial.reload();
  protected readonly never = () => false;

  protected readonly rangeLabel = computed(() => `${formatCompetence(this.range().from)} a ${formatCompetence(this.range().to)}`);
  protected readonly lastLabel = computed(() => {
    const months = this.energy.hasValue() ? this.energy.value()?.months : null;
    return months?.length ? `último mês (${formatCompetence(months[months.length - 1].competence)})` : formatCompetence(this.range().to);
  });

  protected readonly findings = computed(() => {
    const s = this.summary.hasValue() ? this.summary.value() : null;
    return [...(s?.findings ?? [])].sort((a, b) => this.sev(a.severity).rank - this.sev(b.severity).rank).slice(0, 8);
  });
  protected readonly sourceCount = computed(() => (this.summary.hasValue() ? (this.summary.value()?.sources.length ?? 0) : 0));
  protected readonly intent = computed(() => {
    const s = this.summary.hasValue() ? this.summary.value() : null;
    return s ? (INTENT_LABEL[s.intent] ?? s.intent) : '';
  });

  protected readonly revenueChart = computed(() => {
    const rows = this.energy.hasValue() ? this.energy.value()?.months : null;
    if (!rows) return null;
    const p = this.theme.chart();
    return {
      tooltip: { formatter: axisTooltip({ 'Margem %': valuePercent }, valueMoney) },
      legend: { data: ['Receita', 'Margem bruta', 'Margem %'] },
      xAxis: { data: rows.map((r) => formatCompetence(r.competence)) },
      yAxis: [
        { type: 'value', axisLabel: { formatter: axisMoney } },
        { type: 'value', axisLabel: { formatter: axisPercent }, splitLine: { show: false } },
      ],
      series: [
        { name: 'Receita', type: 'bar', barMaxWidth: 18, itemStyle: { color: p.categorical[0] }, data: rows.map((r) => toChartNumber(r.revenueBrl)) },
        { name: 'Margem bruta', type: 'bar', barMaxWidth: 18, itemStyle: { color: p.positive }, data: rows.map((r) => toChartNumber(r.grossMarginBrl)) },
        { name: 'Margem %', type: 'line', yAxisIndex: 1, symbolSize: 5, itemStyle: { color: p.categorical[2] }, lineStyle: { color: p.categorical[2], width: 2 }, data: rows.map((r) => toChartNumber(r.grossMarginPct)) },
      ],
    };
  });

  protected readonly cashChart = computed(() => {
    const rows = this.financial.hasValue() ? this.financial.value()?.monthly : null;
    if (!rows) return null;
    const p = this.theme.chart();
    return {
      tooltip: { formatter: axisTooltip({}, valueMoney) },
      legend: { data: ['Faturado', 'Recebido'] },
      xAxis: { data: rows.map((r) => formatCompetence(r.month)) },
      yAxis: { type: 'value', axisLabel: { formatter: axisMoney } },
      series: [
        { name: 'Faturado', type: 'bar', barMaxWidth: 18, itemStyle: { color: p.categorical[0] }, data: rows.map((r) => toChartNumber(r.invoiced)) },
        { name: 'Recebido', type: 'bar', barMaxWidth: 18, itemStyle: { color: p.categorical[1] }, data: rows.map((r) => toChartNumber(r.received)) },
      ],
    };
  });

  protected sev(s: Severity) {
    return SEVERITY[s] ?? SEVERITY.INFO;
  }
  protected readonly money = (v: string) => formatMoney(v);
  protected readonly moneyC = (v: string) => formatMoneyCompact(v);
  protected readonly mwh = (v: string) => formatEnergy(v);
  protected readonly mwh0 = (v: string) => formatEnergy(v, 'MWh', 0);
  protected readonly comp = (v: string) => formatCompetence(v);
  protected readonly int = (v: number) => formatDecimal(v, 0);
  protected readonly dec = (v: string | null, d = 2) => (v == null ? '—' : formatDecimal(v, d));
  protected readonly pct = (v: string | null) => (v == null ? '—' : formatPercent(v));
  protected readonly ratio = (v: string | null) => (v == null ? '—' : formatPercent(v, { scale: 'ratio' }));
}
