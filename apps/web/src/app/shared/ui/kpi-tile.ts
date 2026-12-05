import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { DecimalInput, decimalSign, formatMoneyCompact, formatPercent, formatDecimal } from '../../core/format/format';
import { Icon } from './icon';

export type DeltaFormat = 'percent' | 'percent-points' | 'money' | 'number';

@Component({
  selector: 'ef-kpi',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="label">
      <span>{{ label() }}</span>
      @if (tone() !== 'neutral') {
        <span class="flag" [attr.data-tone]="tone()" aria-hidden="true"></span>
      }
    </div>
    <div class="value" [attr.title]="exact()">{{ value() }}</div>
    <div class="foot">
      @if (hasDelta()) {
        <span class="delta" [attr.data-dir]="direction()">
          <ef-icon [name]="sign() > 0 ? 'arrow-up' : sign() < 0 ? 'arrow-down' : 'minus'" [size]="12" [strokeWidth]="2.25" />
          {{ deltaText() }}
          <span class="sr-only">{{ direction() === 'good' ? '(favorável)' : direction() === 'bad' ? '(desfavorável)' : '' }}</span>
        </span>
      }
      @if (hint()) {
        <span class="hint">{{ hint() }}</span>
      }
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: 6px; min-width: 0; padding: var(--ef-space-3) var(--ef-space-4); background: var(--ef-color-surface); border: 1px solid var(--ef-color-border); border-radius: var(--ef-radius-md); }
    .label { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: var(--ef-text-sm); color: var(--ef-color-text-muted); font-weight: var(--ef-weight-medium); }
    .label span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .flag { width: 8px; height: 8px; border-radius: 50%; }
    .flag[data-tone='negative'] { background: var(--ef-color-negative); }
    .flag[data-tone='warning'] { background: var(--ef-color-warning); }
    .flag[data-tone='positive'] { background: var(--ef-color-positive); }
    .value { font-size: var(--ef-text-xxl); font-weight: var(--ef-weight-semibold); color: var(--ef-color-text-primary); font-variant-numeric: tabular-nums; letter-spacing: -0.01em; line-height: 1.15; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .foot { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; min-height: 18px; font-size: var(--ef-text-sm); }
    .delta { display: inline-flex; align-items: center; gap: 2px; font-weight: var(--ef-weight-medium); font-variant-numeric: tabular-nums; color: var(--ef-color-text-secondary); }
    .delta[data-dir='good'] { color: var(--ef-color-positive); }
    .delta[data-dir='bad'] { color: var(--ef-color-negative); }
    .hint { color: var(--ef-color-text-muted); }
  `,
})
export class KpiTile {
  readonly label = input.required<string>();
  readonly value = input.required<string>();
  readonly exact = input<string | null>(null);
  readonly hint = input<string | null>(null);
  readonly delta = input<DecimalInput>(null);
  readonly deltaFormat = input<DeltaFormat>('percent');
  readonly deltaScale = input<'ratio' | 'percent'>('percent');
  /** Whether an increase is favorable (revenue) or unfavorable (overdue, churn). */
  readonly higherIsBetter = input(true);
  readonly tone = input<'neutral' | 'positive' | 'negative' | 'warning'>('neutral');

  protected readonly hasDelta = computed(() => this.delta() !== null && this.delta() !== undefined && this.delta() !== '');
  protected readonly sign = computed(() => decimalSign(this.delta()));
  protected readonly direction = computed(() => {
    const s = this.sign();
    if (s === 0) return 'flat';
    return (s > 0) === this.higherIsBetter() ? 'good' : 'bad';
  });
  protected readonly deltaText = computed(() => {
    const d = this.delta();
    switch (this.deltaFormat()) {
      case 'money':
        return formatMoneyCompact(d).startsWith('-') ? formatMoneyCompact(d) : '+' + formatMoneyCompact(d);
      case 'number':
        return formatDecimal(d, 0, { signed: true });
      case 'percent-points':
        return formatDecimal(this.deltaScale() === 'ratio' ? scaleRatio(d) : d, 1, { signed: true }) + ' p.p.';
      default:
        return formatPercent(d, { scale: this.deltaScale(), decimals: 1, signed: true });
    }
  });
}

function scaleRatio(d: DecimalInput): string {
  return formatPercent(d, { scale: 'ratio', decimals: 4 }).replace('%', '').replace(/\./g, '').replace(',', '.');
}

