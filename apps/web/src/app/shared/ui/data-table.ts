import { ChangeDetectionStrategy, Component, Resource, computed, input, model, output } from '@angular/core';
import { MatPaginatorModule, PageEvent } from '@angular/material/paginator';
import { Page } from '../../core/api/api-client';
import {
  formatCompetence,
  formatDate,
  formatDateTime,
  formatDecimal,
  formatEnergy,
  formatMoney,
  formatPercent,
} from '../../core/format/format';
import { Icon } from './icon';
import { ErrorState, EmptyState, Skeleton } from './states';
import { StatusBadge, Tone } from './status-badge';

export type ColumnType =
  | 'text'
  | 'strong'
  | 'mono'
  | 'money'
  | 'energy'
  | 'percent'
  | 'ratio'
  | 'integer'
  | 'decimal'
  | 'date'
  | 'datetime'
  | 'competence'
  | 'status';

export interface Column<T> {
  key: string;
  header: string;
  type?: ColumnType;
  sortable?: boolean;
  /** API sort field when it differs from key. */
  sortKey?: string;
  align?: 'start' | 'end' | 'center';
  width?: string;
  value?: (row: T) => unknown;
  sub?: (row: T) => string | null | undefined;
  tone?: (row: T) => Tone | null | undefined;
  statusDomain?: string;
  hideBelow?: 'md' | 'lg';
}

export interface TableQuery {
  page: number;
  size: number;
  sort: string | null;
}

export function tableQuery(size = 20, sort: string | null = null): TableQuery {
  return { page: 0, size, sort };
}

const NUMERIC: ColumnType[] = ['money', 'energy', 'percent', 'ratio', 'integer', 'decimal'];

function read(row: unknown, key: string): unknown {
  return key.split('.').reduce<unknown>((acc, k) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[k] : undefined), row);
}

@Component({
  selector: 'ef-data-table',
  imports: [MatPaginatorModule, StatusBadge, Icon, Skeleton, ErrorState, EmptyState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ref()?.error()) {
      <div class="pad"><ef-error-state [error]="ref()!.error()" (retry)="ref()!.reload()" /></div>
    } @else if (!page()) {
      <ef-skeleton kind="table" [rows]="Math.min(query().size, 10)" />
    } @else {
      <div class="scroller" [style.max-height]="maxHeight()" tabindex="0" [attr.aria-label]="caption()" role="region">
        @if (ref()?.isLoading()) {
          <div class="reloading" role="progressbar" aria-label="Atualizando"></div>
        }
        <table [class.clickable]="clickable()">
          <caption class="sr-only">{{ caption() }}</caption>
          <thead>
            <tr>
              @for (c of columns(); track c.key) {
                <th
                  scope="col"
                  [style.width]="c.width"
                  [attr.data-align]="alignOf(c)"
                  [attr.data-hide]="c.hideBelow"
                  [attr.aria-sort]="ariaSort(c)"
                >
                  @if (c.sortable) {
                    <button type="button" class="sort" (click)="toggleSort(c)">
                      {{ c.header }}
                      <ef-icon [name]="sortIcon(c)" [size]="12" [class.active]="sortDir(c) !== null" />
                    </button>
                  } @else {
                    {{ c.header }}
                  }
                </th>
              }
            </tr>
          </thead>
          <tbody>
            @for (row of page()!.items; track trackRow(row, $index)) {
              <tr
                (click)="clickable() && rowClick.emit(row)"
                (keydown.enter)="clickable() && rowClick.emit(row)"
                [attr.tabindex]="clickable() ? 0 : null"
                [class.selected]="selected() !== null && selected() === row"
              >
                @for (c of columns(); track c.key) {
                  <td [attr.data-align]="alignOf(c)" [attr.data-hide]="c.hideBelow" [attr.data-tone]="c.tone?.(row) ?? null" [attr.data-type]="c.type ?? 'text'">
                    @if (c.type === 'status') {
                      <ef-status-badge [status]="$any(cell(row, c))" [domain]="c.statusDomain" />
                    } @else {
                      <span class="v">{{ text(row, c) }}</span>
                      @if (c.sub?.(row); as s) {
                        <span class="sub">{{ s }}</span>
                      }
                    }
                  </td>
                }
              </tr>
            } @empty {
              <tr class="empty-row">
                <td [attr.colspan]="columns().length">
                  <ef-empty-state [title]="emptyTitle()" [message]="emptyMessage()" />
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
      @if (paginated() && !rows()) {
        <mat-paginator
          [length]="page()!.total"
          [pageIndex]="query().page"
          [pageSize]="query().size"
          [pageSizeOptions]="[10, 20, 50, 100]"
          (page)="onPage($event)"
          aria-label="Paginação"
        />
      }
    }
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .pad { padding: var(--ef-space-4); }
    .scroller { position: relative; overflow: auto; outline-offset: -2px; }
    table { width: 100%; border-collapse: separate; border-spacing: 0; font-size: var(--ef-text-md); font-variant-numeric: tabular-nums; }
    thead th { position: sticky; top: 0; z-index: 1; background: var(--ef-color-surface-subtle); color: var(--ef-color-text-muted); font-size: var(--ef-text-sm); font-weight: var(--ef-weight-medium); text-align: left; padding: 0 var(--ef-space-3); height: 34px; border-bottom: 1px solid var(--ef-color-border); white-space: nowrap; }
    th[data-align='end'], td[data-align='end'] { text-align: right; }
    th[data-align='center'], td[data-align='center'] { text-align: center; }
    th[data-align='end'] .sort { flex-direction: row-reverse; }
    .sort { display: inline-flex; align-items: center; gap: 4px; border: 0; background: none; padding: 0; font: inherit; color: inherit; cursor: pointer; }
    .sort:hover { color: var(--ef-color-text-primary); }
    .sort ef-icon { opacity: 0.45; }
    .sort ef-icon.active { opacity: 1; color: var(--ef-color-accent); }
    td { padding: 7px var(--ef-space-3); border-bottom: 1px solid var(--ef-color-border); color: var(--ef-color-text-primary); vertical-align: middle; height: 36px; box-sizing: border-box; }
    td[data-type='money'], td[data-type='energy'], td[data-type='percent'], td[data-type='ratio'], td[data-type='integer'], td[data-type='decimal'] { white-space: nowrap; }
    td[data-type='mono'] .v { font-family: var(--ef-font-mono); font-size: var(--ef-text-sm); }
    td[data-type='strong'] .v { font-weight: var(--ef-weight-medium); }
    td[data-type='date'], td[data-type='datetime'], td[data-type='competence'] { white-space: nowrap; color: var(--ef-color-text-secondary); }
    td[data-tone='negative'] .v { color: var(--ef-color-negative); font-weight: var(--ef-weight-medium); }
    td[data-tone='positive'] .v { color: var(--ef-color-positive); }
    td[data-tone='warning'] .v { color: var(--ef-color-warning); font-weight: var(--ef-weight-medium); }
    td[data-tone='info'] .v { color: var(--ef-color-info); }
    td[data-tone='neutral'] .v { color: var(--ef-color-text-muted); }
    .sub { display: block; font-size: var(--ef-text-sm); color: var(--ef-color-text-muted); margin-top: 1px; }
    tbody tr:hover td { background: var(--ef-color-surface-hover); }
    table.clickable tbody tr:not(.empty-row) { cursor: pointer; }
    tbody tr.selected td { background: var(--ef-color-surface-selected); }
    tbody tr:focus-visible { outline: 2px solid var(--ef-color-focus-ring); outline-offset: -2px; }
    .empty-row td { border-bottom: 0; }
    .empty-row:hover td { background: transparent; }
    .reloading { position: sticky; top: 0; left: 0; height: 2px; background: var(--ef-color-accent); opacity: 0.6; z-index: 2; margin-bottom: -2px; }
    mat-paginator { border-top: 1px solid var(--ef-color-border); }
    @media (max-width: 900px) { [data-hide='md'] { display: none; } }
    @media (max-width: 1200px) { [data-hide='lg'] { display: none; } }
  `,
})
export class DataTable<T> {
  readonly ref = input<(Resource<Page<T> | undefined> & { reload(): boolean }) | null>(null);
  /** Static rows (already loaded elsewhere); disables pagination. */
  readonly rows = input<T[] | null>(null);
  readonly columns = input.required<Column<T>[]>();
  readonly query = model<TableQuery>(tableQuery());
  readonly caption = input('Tabela de dados');
  readonly clickable = input(false);
  readonly paginated = input(true);
  readonly maxHeight = input<string | null>(null);
  readonly emptyTitle = input('Nenhum registro encontrado');
  readonly emptyMessage = input<string | null>('Ajuste os filtros ou o período selecionado.');
  readonly selected = input<T | null>(null);
  readonly trackBy = input<string>('id');
  readonly rowClick = output<T>();

  protected readonly Math = Math;
  protected readonly page = computed<Page<T> | null>(() => {
    const rows = this.rows();
    if (rows) return { items: rows, page: 0, size: rows.length, total: rows.length };
    const r = this.ref();
    return r?.hasValue() ? (r.value() ?? null) : null;
  });

  protected trackRow(row: T, index: number): unknown {
    return read(row, this.trackBy()) ?? index;
  }

  protected alignOf(c: Column<T>): string {
    return c.align ?? (NUMERIC.includes(c.type ?? 'text') ? 'end' : 'start');
  }

  protected cell(row: T, c: Column<T>): unknown {
    return c.value ? c.value(row) : read(row, c.key);
  }

  protected text(row: T, c: Column<T>): string {
    const v = this.cell(row, c) as string | number | null | undefined;
    switch (c.type) {
      case 'money':
        return formatMoney(v);
      case 'energy':
        return formatEnergy(v);
      case 'percent':
        return formatPercent(v, { scale: 'percent' });
      case 'ratio':
        return formatPercent(v, { scale: 'ratio' });
      case 'integer':
        return formatDecimal(v, 0);
      case 'decimal':
        return formatDecimal(v, 2);
      case 'date':
        return formatDate(v as string);
      case 'datetime':
        return formatDateTime(v as string);
      case 'competence':
        return formatCompetence(v as string);
      default:
        return v === null || v === undefined || v === '' ? '—' : String(v);
    }
  }

  private sortField(c: Column<T>): string {
    return c.sortKey ?? c.key;
  }

  protected sortDir(c: Column<T>): 'asc' | 'desc' | null {
    const s = this.query().sort;
    if (!s) return null;
    const [f, d] = s.split(',');
    return f === this.sortField(c) ? (d === 'desc' ? 'desc' : 'asc') : null;
  }

  protected sortIcon(c: Column<T>): string {
    const d = this.sortDir(c);
    return d === 'asc' ? 'arrow-up' : d === 'desc' ? 'arrow-down' : 'sort';
  }

  protected ariaSort(c: Column<T>): string | null {
    if (!c.sortable) return null;
    const d = this.sortDir(c);
    return d === 'asc' ? 'ascending' : d === 'desc' ? 'descending' : 'none';
  }

  protected toggleSort(c: Column<T>): void {
    const d = this.sortDir(c);
    const next = d === null ? 'desc' : d === 'desc' ? 'asc' : null;
    this.query.update((q) => ({ ...q, page: 0, sort: next ? `${this.sortField(c)},${next}` : null }));
  }

  protected onPage(e: PageEvent): void {
    this.query.update((q) => ({ ...q, page: e.pageIndex, size: e.pageSize }));
  }
}
