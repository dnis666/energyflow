import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import type { EChartsCoreOption } from 'echarts/core';
import { NgxEchartsDirective } from 'ngx-echarts';
import { ChartPalette, ColorScheme, fontFamily } from '@energyflow/design-tokens';
import { ThemeService } from '../../core/theme/theme.service';
import { ErrorState, EmptyState, Skeleton } from './states';

type Opt = Record<string, unknown>;

function asArray(v: unknown): Opt[] {
  if (!v) return [];
  return (Array.isArray(v) ? v : [v]) as Opt[];
}

function styleAxis(axis: Opt, p: ChartPalette): Opt {
  const isValue = axis['type'] === 'value' || axis['type'] === undefined;
  return {
    axisLine: { show: !isValue, lineStyle: { color: p.axis } },
    axisTick: { show: false },
    splitLine: { show: isValue, lineStyle: { color: p.grid } },
    ...axis,
    axisLabel: { color: p.label, fontSize: 11, fontFamily: fontFamily.sans, ...(axis['axisLabel'] as Opt | undefined) },
    nameTextStyle: { color: p.label, fontSize: 11, ...(axis['nameTextStyle'] as Opt | undefined) },
  };
}

export function applyChartTheme(option: Opt, p: ChartPalette, c: ColorScheme): Opt {
  const out: Opt = {
    color: p.categorical,
    backgroundColor: 'transparent',
    animationDuration: 250,
    textStyle: { fontFamily: fontFamily.sans, color: c.textSecondary },
    grid: { left: 8, right: 16, top: 36, bottom: 8, containLabel: true },
    ...option,
  };
  out['legend'] = {
    top: 0,
    left: 0,
    icon: 'roundRect',
    itemWidth: 10,
    itemHeight: 10,
    textStyle: { color: c.textSecondary, fontSize: 12 },
    ...(option['legend'] as Opt | undefined),
  };
  out['tooltip'] = {
    trigger: 'axis',
    backgroundColor: p.tooltipBg,
    borderWidth: 0,
    textStyle: { color: p.tooltipText, fontSize: 12, fontFamily: fontFamily.sans },
    axisPointer: { type: 'line', lineStyle: { color: p.axis } },
    ...(option['tooltip'] as Opt | undefined),
  };
  if (option['xAxis']) out['xAxis'] = asArray(option['xAxis']).map((a) => styleAxis({ type: 'category', ...a }, p));
  if (option['yAxis']) out['yAxis'] = asArray(option['yAxis']).map((a) => styleAxis(a, p));
  return out;
}

@Component({
  selector: 'ef-chart-panel',
  imports: [NgxEchartsDirective, Skeleton, ErrorState, EmptyState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'ef-panel' },
  template: `
    <header class="ef-panel__header">
      <div>
        <h2 class="ef-panel__title">{{ title() }}</h2>
        @if (subtitle()) {
          <p class="ef-panel__subtitle">{{ subtitle() }}</p>
        }
      </div>
      <ng-content select="[panel-actions]" />
    </header>
    <div class="body">
      @if (error()) {
        <ef-error-state [error]="error()" [compact]="compactError()" (retry)="retry()?.()" />
      } @else if (loading()) {
        <ef-skeleton kind="chart" [height]="height()" />
      } @else if (empty() || !options()) {
        <ef-empty-state [title]="emptyTitle()" [message]="emptyMessage()" />
      } @else {
        <div
          class="chart"
          role="img"
          [attr.aria-label]="ariaLabel() || title()"
          echarts
          [options]="themed()"
          [autoResize]="true"
          [style.height.px]="height()"
        ></div>
      }
      <ng-content />
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; min-width: 0; }
    .body { padding: var(--ef-space-3) var(--ef-space-4) var(--ef-space-4); flex: 1; min-width: 0; }
    .chart { width: 100%; }
  `,
})
export class ChartPanel {
  readonly title = input.required<string>();
  readonly subtitle = input<string | null>(null);
  readonly options = input<Opt | null>(null);
  readonly height = input(260);
  readonly loading = input(false);
  readonly error = input<unknown>(null);
  readonly empty = input(false);
  readonly emptyTitle = input('Sem dados para o período');
  readonly emptyMessage = input<string | null>(null);
  readonly ariaLabel = input<string | null>(null);
  readonly retry = input<(() => void) | null>(null);
  readonly compactError = input(false);

  private readonly theme = inject(ThemeService);
  protected readonly themed = computed(() => {
    const o = this.options();
    return (o ? applyChartTheme(o, this.theme.chart(), this.theme.colors()) : {}) as EChartsCoreOption;
  });
}
