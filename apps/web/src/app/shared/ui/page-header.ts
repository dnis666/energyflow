import { ChangeDetectionStrategy, Component, computed, input, model } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatSelectModule } from '@angular/material/select';
import { competenceRange, currentCompetence, formatCompetence, shiftCompetence } from '../../core/format/format';

@Component({
  selector: 'ef-page-header',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="top">
      <div class="titles">
        @if (eyebrow()) {
          <p class="eyebrow">{{ eyebrow() }}</p>
        }
        <h1>{{ title() }}</h1>
        @if (subtitle()) {
          <p class="subtitle">{{ subtitle() }}</p>
        }
      </div>
      <div class="actions"><ng-content select="[header-actions]" /></div>
    </div>
    <div class="filters"><ng-content select="[header-filters]" /></div>
  `,
  styles: `
    :host { display: block; margin-bottom: var(--ef-space-4); }
    .top { display: flex; align-items: flex-end; justify-content: space-between; gap: var(--ef-space-4); flex-wrap: wrap; }
    .titles { min-width: 0; }
    .eyebrow { margin: 0 0 2px; font-size: var(--ef-text-sm); color: var(--ef-color-text-muted); font-weight: var(--ef-weight-medium); }
    h1 { margin: 0; font-size: var(--ef-text-xl); font-weight: var(--ef-weight-semibold); color: var(--ef-color-text-primary); letter-spacing: -0.005em; }
    .subtitle { margin: 2px 0 0; font-size: var(--ef-text-md); color: var(--ef-color-text-muted); }
    .actions { display: flex; gap: var(--ef-space-2); align-items: center; flex-wrap: wrap; }
    .filters { display: flex; gap: var(--ef-space-3); align-items: center; flex-wrap: wrap; margin-top: var(--ef-space-3); }
    .filters:empty { display: none; }
  `,
})
export class PageHeader {
  readonly title = input.required<string>();
  readonly subtitle = input<string | null>(null);
  readonly eyebrow = input<string | null>(null);
}

export interface CompetenceRangeValue {
  from: string;
  to: string;
}

export function defaultCompetenceRange(months = 12, endOffset = -1): CompetenceRangeValue {
  const to = shiftCompetence(currentCompetence(), endOffset);
  return { from: shiftCompetence(to, -(months - 1)), to };
}

@Component({
  selector: 'ef-competence-range',
  imports: [MatSelectModule, FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fieldset>
      <legend class="sr-only">{{ label() }}</legend>
      <span class="lbl" aria-hidden="true">{{ label() }}</span>
      <mat-select class="ef-compact-select" aria-label="Competência inicial" [ngModel]="value().from" (ngModelChange)="setFrom($event)">
        @for (c of options(); track c) {
          <mat-option [value]="c">{{ fmt(c) }}</mat-option>
        }
      </mat-select>
      <span class="sep" aria-hidden="true">até</span>
      <mat-select class="ef-compact-select" aria-label="Competência final" [ngModel]="value().to" (ngModelChange)="setTo($event)">
        @for (c of options(); track c) {
          <mat-option [value]="c" [disabled]="c < value().from">{{ fmt(c) }}</mat-option>
        }
      </mat-select>
      <div class="presets" role="group" aria-label="Períodos rápidos">
        @for (p of presets; track p.months) {
          <button type="button" class="chip" [class.active]="isPreset(p.months)" (click)="applyPreset(p.months)">{{ p.label }}</button>
        }
      </div>
    </fieldset>
  `,
  styles: `
    fieldset { display: flex; align-items: center; gap: var(--ef-space-2); border: 0; margin: 0; padding: 0; flex-wrap: wrap; }
    .lbl, .sep { font-size: var(--ef-text-sm); color: var(--ef-color-text-muted); }
    .lbl { font-weight: var(--ef-weight-medium); margin-right: 2px; }
    mat-select { width: 112px; }
    .presets { display: inline-flex; margin-left: var(--ef-space-2); border: 1px solid var(--ef-color-border-strong); border-radius: var(--ef-radius-md); overflow: hidden; }
    .chip { border: 0; background: var(--ef-color-surface); color: var(--ef-color-text-secondary); font: inherit; font-size: var(--ef-text-sm); padding: 0 10px; height: 30px; cursor: pointer; border-right: 1px solid var(--ef-color-border); }
    .chip:last-child { border-right: 0; }
    .chip:hover { background: var(--ef-color-surface-hover); }
    .chip.active { background: var(--ef-color-accent-subtle); color: var(--ef-color-accent); font-weight: var(--ef-weight-medium); }
  `,
})
export class CompetenceRange {
  readonly value = model.required<CompetenceRangeValue>();
  readonly label = input('Competência');
  readonly monthsBack = input(36);
  readonly monthsAhead = input(12);

  protected readonly presets = [
    { label: '3M', months: 3 },
    { label: '6M', months: 6 },
    { label: '12M', months: 12 },
    { label: '24M', months: 24 },
  ];

  protected readonly options = computed(() => {
    const now = currentCompetence();
    return competenceRange(shiftCompetence(now, -this.monthsBack()), shiftCompetence(now, this.monthsAhead())).reverse();
  });

  protected fmt = formatCompetence;

  setFrom(from: string): void {
    const to = this.value().to < from ? from : this.value().to;
    this.value.set({ from, to });
  }

  setTo(to: string): void {
    const from = this.value().from > to ? to : this.value().from;
    this.value.set({ from, to });
  }

  isPreset(months: number): boolean {
    const v = this.value();
    return shiftCompetence(v.to, -(months - 1)) === v.from;
  }

  applyPreset(months: number): void {
    const to = this.value().to;
    this.value.set({ from: shiftCompetence(to, -(months - 1)), to });
  }
}
