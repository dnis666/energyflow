import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { asPage } from '../../core/api/energy.api';
import { CreditExposure, FinancialApi } from '../../core/api/financial.api';
import { axisMoney, axisTooltip, valueMoney } from '../../core/format/chart-format';
import { formatCompetence, formatDecimal, formatMoney, formatMoneyCompact, formatPercent, toChartNumber } from '../../core/format/format';
import { ThemeService } from '../../core/theme/theme.service';
import { Column } from '../../shared/ui/data-table';
import { defaultCompetenceRange } from '../../shared/ui/page-header';
import { SHARED } from '../../shared/shared';

@Component({
  selector: 'ef-financial-dashboard',
  imports: [...SHARED],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ef-page-header title="Dashboard financeiro" eyebrow="Financeiro" subtitle="Receita reconhecida, recebimentos, carteira a receber e inadimplência">
      <ef-competence-range header-filters [(value)]="range" />
    </ef-page-header>

    <div class="ef-stack">
      <ef-async [ref]="dashboard" skeleton="kpis" [rows]="6" [isEmpty]="never">
        <ng-template [efReady]="dashboard" let-d>
          <div class="ef-kpi-row">
            <ef-kpi label="Receita reconhecida" [value]="mc(d.kpis.revenueRecognized)" [exact]="m(d.kpis.revenueRecognized)" [hint]="period()" />
            <ef-kpi label="Recebido" [value]="mc(d.kpis.received)" [exact]="m(d.kpis.received)" [hint]="period()" />
            <ef-kpi label="Contas a receber" [value]="mc(d.kpis.arOutstanding)" [exact]="m(d.kpis.arOutstanding)" [hint]="'DSO ' + days(d.kpis.dsoDays)" />
            <ef-kpi
              label="Vencido"
              [value]="mc(d.kpis.overdueAmount)"
              [exact]="m(d.kpis.overdueAmount)"
              [hint]="int(d.kpis.overdueCount) + ' faturas · inadimplência ' + pct(d.kpis.defaultRatePct)"
              [tone]="d.kpis.overdueCount > 0 ? 'negative' : 'neutral'"
            />
            <ef-kpi label="Contas a pagar" [value]="mc(d.kpis.apOutstanding)" [exact]="m(d.kpis.apOutstanding)" hint="Fornecedores de energia" />
            <ef-kpi label="Posição de caixa" [value]="mc(d.kpis.cashPosition)" [exact]="m(d.kpis.cashPosition)" [hint]="'Em ' + date(d.asOf)" />
          </div>
        </ng-template>
      </ef-async>

      <div class="ef-grid-main-side">
        <ef-chart-panel
          title="Faturado, reconhecido e recebido"
          subtitle="R$ por competência"
          [options]="revenueChart()"
          [loading]="dashboard.isLoading() && !dashboard.hasValue()"
          [error]="dashboard.error()"
          [compactError]="true"
          [empty]="!!monthly() && !monthly()!.length"
          [height]="300"
        />
        <section class="ef-panel">
          <header class="ef-panel__header">
            <div>
              <h2 class="ef-panel__title">Aging da carteira</h2>
              <p class="ef-panel__subtitle">Saldo em aberto por faixa de vencimento</p>
            </div>
          </header>
          <div class="ef-panel__body">
            <ef-async [ref]="aging" skeleton="list" [rows]="5" [isEmpty]="noBuckets">
              <ng-template [efReady]="aging" let-a>
                <ul class="aging">
                  @for (b of a.buckets; track b.code) {
                    <li>
                      <span class="bk">{{ bucketLabel(b.code, b.bucket) }}</span>
                      <span class="cnt ef-muted">{{ b.count }} fat.</span>
                      <span class="val num" [class.ef-negative]="b.code === 'DAYS_90_PLUS' && b.count > 0">{{ b.outstanding | money }}</span>
                    </li>
                  }
                  <li class="total">
                    <span class="bk">Total em aberto</span>
                    <span class="cnt"></span>
                    <span class="val num">{{ a.totalOutstanding | money }}</span>
                  </li>
                </ul>
              </ng-template>
            </ef-async>
          </div>
        </section>
      </div>

      <div class="ef-grid-main-side">
        <ef-chart-panel
          title="Resultado de liquidação (MCP)"
          subtitle="Resultado mensal das liquidações simuladas"
          [options]="settlementChart()"
          [loading]="dashboard.isLoading() && !dashboard.hasValue()"
          [error]="dashboard.error()"
          [compactError]="true"
          [empty]="!!monthly() && !monthly()!.length"
          [height]="240"
        />
        <section class="ef-panel">
          <header class="ef-panel__header">
            <div>
              <h2 class="ef-panel__title">Indicadores do período</h2>
              <p class="ef-panel__subtitle">Calculados a partir dos lançamentos persistidos</p>
            </div>
          </header>
          <div class="ef-panel__body">
            @if (dashboard.hasValue() && dashboard.value(); as d) {
              <dl class="ef-dl">
                <dt>DSO</dt>
                <dd>{{ days(d.kpis.dsoDays) }}</dd>
                <dt>Taxa de inadimplência</dt>
                <dd>{{ pct(d.kpis.defaultRatePct) }}</dd>
                <dt>Encargos de atraso a receber</dt>
                <dd class="num">{{ d.kpis.lateFeesOutstanding | money }}</dd>
                <dt>Resultado de liquidação</dt>
                <dd class="num" [class.ef-negative]="d.kpis.settlementResult.startsWith('-')">{{ d.kpis.settlementResult | money }}</dd>
                <dt>Data de referência</dt>
                <dd>{{ d.asOf | dateBr }}</dd>
              </dl>
            } @else if (dashboard.error()) {
              <ef-error-state [error]="dashboard.error()" [compact]="true" />
            } @else {
              <ef-skeleton kind="list" [rows]="5" />
            }
          </div>
        </section>
      </div>

      <section class="ef-panel">
        <header class="ef-panel__header">
          <div>
            <h2 class="ef-panel__title">Maior exposição de crédito</h2>
            <p class="ef-panel__subtitle">Clientes com maior saldo em aberto + faturamento previsto (3 meses) frente ao limite</p>
          </div>
        </header>
        <ef-data-table [ref]="risk" [columns]="riskColumns" [paginated]="false" caption="Exposição de crédito por cliente" trackBy="customerId" emptyTitle="Nenhuma exposição registrada" [emptyMessage]="null" />
      </section>
    </div>
  `,
  styles: `
    .aging { list-style: none; margin: 0; padding: 0; font-size: var(--ef-text-md); }
    .aging li { display: grid; grid-template-columns: 1fr auto minmax(120px, auto); gap: var(--ef-space-3); align-items: center; padding: 8px 0; border-bottom: 1px solid var(--ef-color-border); }
    .aging li.total { border-bottom: 0; font-weight: var(--ef-weight-semibold); }
    .aging .val { text-align: right; }
    .aging .cnt { font-size: var(--ef-text-sm); text-align: right; }
  `,
})
export class FinancialDashboardPage {
  private readonly api = inject(FinancialApi);
  private readonly theme = inject(ThemeService);

  protected readonly range = signal(defaultCompetenceRange(12));
  protected readonly dashboard = rxResource({ params: () => this.range(), stream: ({ params }) => this.api.dashboard(params) });
  protected readonly aging = rxResource({ stream: () => this.api.aging() });
  protected readonly risk = rxResource({ stream: () => this.api.topRisk(10).pipe(map(asPage)) });

  protected readonly monthly = computed(() => (this.dashboard.hasValue() ? (this.dashboard.value()?.monthly ?? null) : null));
  protected readonly period = computed(() => `${formatCompetence(this.range().from)} a ${formatCompetence(this.range().to)}`);
  protected readonly never = () => false;
  protected readonly noBuckets = (a: { buckets: unknown[] }) => !a.buckets.length;
  protected readonly m = formatMoney;
  protected readonly mc = formatMoneyCompact;
  protected readonly int = (v: number) => formatDecimal(v, 0);
  protected readonly pct = (v: string | null) => (v ? formatPercent(v) : '—');
  protected readonly days = (v: string | null) => (v ? `${formatDecimal(v, 1)} dias` : '—');
  protected readonly date = (v: string) => v.split('-').reverse().join('/');

  protected bucketLabel(code: string, fallback: string): string {
    return (
      { NOT_DUE: 'A vencer', DAYS_0_30: '1 a 30 dias', DAYS_31_60: '31 a 60 dias', DAYS_61_90: '61 a 90 dias', DAYS_90_PLUS: 'Acima de 90 dias' } as Record<string, string>
    )[code] ?? fallback;
  }

  protected readonly riskColumns: Column<CreditExposure>[] = [
    { key: 'customerName', header: 'Cliente', type: 'strong', sub: (r) => r.cnpj },
    { key: 'riskRating', header: 'Rating', align: 'center' },
    { key: 'creditLimit', header: 'Limite', type: 'money', hideBelow: 'lg' },
    { key: 'outstanding', header: 'Em aberto', type: 'money' },
    { key: 'overdue', header: 'Vencido', type: 'money', tone: (r) => (r.overdue !== '0.00' ? 'negative' : null) },
    { key: 'scheduledNext3Months', header: 'Previsto 3M', type: 'money', hideBelow: 'lg' },
    { key: 'exposure', header: 'Exposição', type: 'money' },
    { key: 'utilizationPct', header: 'Uso do limite', type: 'percent', tone: (r) => (r.utilizationPct && Number(r.utilizationPct) >= 100 ? 'negative' : null) },
  ];

  protected readonly revenueChart = computed(() => {
    const rows = this.monthly();
    if (!rows) return null;
    const p = this.theme.chart();
    return {
      tooltip: { formatter: axisTooltip({}, valueMoney) },
      legend: { data: ['Faturado', 'Receita reconhecida', 'Recebido'] },
      xAxis: { data: rows.map((r) => formatCompetence(r.month)) },
      yAxis: { type: 'value', axisLabel: { formatter: axisMoney } },
      series: [
        { name: 'Faturado', type: 'bar', barMaxWidth: 14, itemStyle: { color: p.categorical[3] }, data: rows.map((r) => toChartNumber(r.invoiced)) },
        { name: 'Receita reconhecida', type: 'bar', barMaxWidth: 14, itemStyle: { color: p.categorical[0] }, data: rows.map((r) => toChartNumber(r.revenueRecognized)) },
        { name: 'Recebido', type: 'line', symbol: 'circle', symbolSize: 4, lineStyle: { width: 2, color: p.positive }, itemStyle: { color: p.positive }, data: rows.map((r) => toChartNumber(r.received)) },
      ],
    };
  });

  protected readonly settlementChart = computed(() => {
    const rows = this.monthly();
    if (!rows) return null;
    const p = this.theme.chart();
    return {
      tooltip: { formatter: axisTooltip({}, valueMoney) },
      legend: { show: false },
      grid: { top: 16 },
      xAxis: { data: rows.map((r) => formatCompetence(r.month)) },
      yAxis: { type: 'value', axisLabel: { formatter: axisMoney } },
      series: [
        {
          name: 'Resultado',
          type: 'bar',
          barMaxWidth: 16,
          data: rows.map((r) => ({ value: toChartNumber(r.settlementResult), itemStyle: { color: r.settlementResult.startsWith('-') ? p.negative : p.positive } })),
        },
      ],
    };
  });
}
