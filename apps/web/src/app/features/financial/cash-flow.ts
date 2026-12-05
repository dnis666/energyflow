import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { CashFlowMonth, FinancialApi } from '../../core/api/financial.api';
import { axisMoney, axisTooltip, valueMoney } from '../../core/format/chart-format';
import { currentCompetence, formatCompetence, shiftCompetence, toChartNumber } from '../../core/format/format';
import { ThemeService } from '../../core/theme/theme.service';
import { Column } from '../../shared/ui/data-table';
import { SHARED } from '../../shared/shared';

const neg = (v: string) => (v.startsWith('-') ? 'negative' : null);

@Component({
  selector: 'ef-cash-flow',
  imports: [...SHARED],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ef-page-header title="Fluxo de caixa" eyebrow="Financeiro" subtitle="Realizado (movimentos de caixa no razão) versus projetado (carteira em aberto e faturamento/pagamentos agendados)">
      <ef-competence-range header-filters [(value)]="range" [monthsAhead]="12" />
    </ef-page-header>

    <div class="ef-stack">
      <ef-chart-panel
        title="Realizado vs. projetado"
        subtitle="Saldo líquido mensal em R$"
        [options]="netChart()"
        [loading]="flow.isLoading() && !flow.hasValue()"
        [error]="flow.error()"
        [retry]="reload"
        [empty]="!!rows() && !rows()!.length"
        emptyTitle="Sem movimentos no período"
        [height]="300"
      />

      <ef-chart-panel
        title="Composição"
        subtitle="Entradas e saídas realizadas, recebíveis e pagáveis projetados"
        [options]="compositionChart()"
        [loading]="flow.isLoading() && !flow.hasValue()"
        [error]="flow.error()"
        [compactError]="true"
        [empty]="!!rows() && !rows()!.length"
        [height]="280"
      />

      <section class="ef-panel">
        <header class="ef-panel__header">
          <div>
            <h2 class="ef-panel__title">Detalhamento mensal</h2>
            <p class="ef-panel__subtitle">Valores calculados pelo serviço financeiro; nenhum total é recalculado no navegador</p>
          </div>
        </header>
        @if (flow.error()) {
          <div class="ef-panel__body"><ef-error-state [error]="flow.error()" [compact]="true" /></div>
        } @else {
          <ef-data-table [rows]="rows()" [columns]="columns" [paginated]="false" caption="Fluxo de caixa mensal" trackBy="month" emptyTitle="Sem movimentos no período" [emptyMessage]="null" />
        }
      </section>
    </div>
  `,
})
export class CashFlowPage {
  private readonly api = inject(FinancialApi);
  private readonly theme = inject(ThemeService);

  protected readonly range = signal({ from: shiftCompetence(currentCompetence(), -6), to: shiftCompetence(currentCompetence(), 5) });
  protected readonly flow = rxResource({ params: () => this.range(), stream: ({ params }) => this.api.cashFlow(params) });
  protected readonly rows = computed<CashFlowMonth[] | null>(() => (this.flow.hasValue() ? (this.flow.value() ?? []) : null));
  protected readonly reload = () => this.flow.reload();

  protected readonly columns: Column<CashFlowMonth>[] = [
    { key: 'month', header: 'Competência', type: 'competence' },
    { key: 'realizedInflow', header: 'Entradas', type: 'money' },
    { key: 'realizedOutflow', header: 'Saídas', type: 'money' },
    { key: 'realizedNet', header: 'Líquido realizado', type: 'money', tone: (r) => neg(r.realizedNet) },
    { key: 'projectedReceivables', header: 'A receber', type: 'money', hideBelow: 'lg' },
    { key: 'projectedScheduledBilling', header: 'Faturamento previsto', type: 'money', hideBelow: 'lg' },
    { key: 'projectedPayables', header: 'A pagar', type: 'money', hideBelow: 'lg' },
    { key: 'projectedScheduledPayables', header: 'Pagamentos previstos', type: 'money', hideBelow: 'lg' },
    { key: 'projectedNet', header: 'Líquido projetado', type: 'money', tone: (r) => neg(r.projectedNet) },
  ];

  protected readonly netChart = computed(() => {
    const rows = this.rows();
    if (!rows) return null;
    const p = this.theme.chart();
    const current = currentCompetence();
    return {
      tooltip: { formatter: axisTooltip({}, valueMoney) },
      legend: { data: ['Realizado', 'Projetado'] },
      xAxis: { data: rows.map((r) => formatCompetence(r.month)) },
      yAxis: { type: 'value', axisLabel: { formatter: axisMoney } },
      series: [
        {
          name: 'Realizado',
          type: 'bar',
          barMaxWidth: 18,
          itemStyle: { color: p.realized },
          data: rows.map((r) => toChartNumber(r.realizedNet)),
        },
        {
          name: 'Projetado',
          type: 'bar',
          barMaxWidth: 18,
          itemStyle: { color: p.projected },
          data: rows.map((r) => toChartNumber(r.projectedNet)),
          markLine: rows.some((r) => r.month === current)
            ? { symbol: 'none', silent: true, lineStyle: { color: p.label, type: 'dashed' }, label: { formatter: 'Hoje', color: p.label }, data: [{ xAxis: formatCompetence(current) }] }
            : undefined,
        },
      ],
    };
  });

  protected readonly compositionChart = computed(() => {
    const rows = this.rows();
    if (!rows) return null;
    const p = this.theme.chart();
    const line = (name: string, color: string, values: (string | null)[], dashed = false) => ({
      name,
      type: 'line',
      symbol: 'circle',
      symbolSize: 4,
      lineStyle: { width: 2, color, type: dashed ? 'dashed' : 'solid' },
      itemStyle: { color },
      data: values.map((v) => toChartNumber(v)),
    });
    return {
      tooltip: { formatter: axisTooltip({}, valueMoney) },
      legend: { data: ['Entradas', 'Saídas', 'A receber (projetado)', 'A pagar (projetado)'] },
      xAxis: { data: rows.map((r) => formatCompetence(r.month)) },
      yAxis: { type: 'value', axisLabel: { formatter: axisMoney } },
      series: [
        line('Entradas', p.positive, rows.map((r) => r.realizedInflow)),
        line('Saídas', p.negative, rows.map((r) => r.realizedOutflow)),
        line('A receber (projetado)', p.positive, rows.map((r) => r.projectedReceivables), true),
        line('A pagar (projetado)', p.negative, rows.map((r) => r.projectedPayables), true),
      ],
    };
  });
}
