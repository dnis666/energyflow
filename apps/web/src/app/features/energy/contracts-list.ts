import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { MatSelectModule } from '@angular/material/select';
import { ContractSummary, EnergyApi } from '../../core/api/energy.api';
import { CONTRACT_STATUSES, CONTRACT_TYPE_LABEL, SUBMARKETS, SUBMARKET_LABEL } from './labels';
import { Page } from '../../core/api/api-client';
import { debounced } from '../../core/util/signals';
import { formatDate } from '../../core/format/format';
import { Column, tableQuery } from '../../shared/ui/data-table';
import { SHARED } from '../../shared/shared';

@Component({
  selector: 'ef-contracts-list',
  imports: [...SHARED, FormsModule, MatSelectModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ef-page-header title="Contratos de energia" eyebrow="Energia" subtitle="Contratos bilaterais de compra e venda no ambiente de contratação livre" />

    <section class="ef-panel">
      <div class="ef-panel__toolbar" role="search">
        <label class="ef-search">
          <span class="sr-only">Buscar contrato</span>
          <ef-icon name="search" [size]="14" />
          <input class="ef-input" type="search" placeholder="Código, cliente ou fornecedor" [ngModel]="search()" (ngModelChange)="search.set($event); resetPage()" />
        </label>
        <mat-select class="ef-compact-select w-status" aria-label="Status" [ngModel]="status()" (ngModelChange)="status.set($event); resetPage()">
          @for (s of statuses; track s.value) {
            <mat-option [value]="s.value">{{ s.label }}</mat-option>
          }
        </mat-select>
        <mat-select class="ef-compact-select w-type" aria-label="Tipo" [ngModel]="type()" (ngModelChange)="type.set($event); resetPage()">
          <mat-option value="">Compra e venda</mat-option>
          <mat-option value="SALE">Venda</mat-option>
          <mat-option value="PURCHASE">Compra</mat-option>
        </mat-select>
        <mat-select class="ef-compact-select w-type" aria-label="Submercado" [ngModel]="submarket()" (ngModelChange)="submarket.set($event); resetPage()">
          <mat-option value="">Todos submercados</mat-option>
          @for (s of submarkets; track s) {
            <mat-option [value]="s">{{ submarketLabel[s] }}</mat-option>
          }
        </mat-select>
        <span class="count ef-muted">
          @if (contracts.hasValue()) {
            {{ contracts.value()?.total ?? 0 }} contratos
          }
        </span>
      </div>
      <ef-data-table
        [ref]="contracts"
        [columns]="columns"
        [(query)]="query"
        [clickable]="true"
        (rowClick)="open($event)"
        caption="Contratos de energia"
      />
    </section>
  `,
  styles: `
    .w-status { width: 200px; }
    .w-type { width: 170px; }
    .count { margin-left: auto; font-size: var(--ef-text-sm); }
  `,
})
export class ContractsList {
  private readonly api = inject(EnergyApi);
  private readonly router = inject(Router);

  protected readonly statuses = CONTRACT_STATUSES;
  protected readonly submarkets = SUBMARKETS;
  protected readonly submarketLabel = SUBMARKET_LABEL;
  protected readonly search = signal('');
  protected readonly status = signal('');
  protected readonly type = signal('');
  protected readonly submarket = signal('');
  protected readonly query = signal(tableQuery(20, 'startDate,desc'));
  private readonly q = debounced(this.search);

  protected readonly contracts = rxResource<Page<ContractSummary>, object>({
    params: () => ({ ...this.query(), q: this.q(), status: this.status(), type: this.type(), submarket: this.submarket() }),
    stream: ({ params }) => this.api.contracts(params),
  });

  protected readonly columns: Column<ContractSummary>[] = [
    { key: 'code', header: 'Contrato', type: 'mono', sortable: true },
    { key: 'counterpartyName', header: 'Contraparte', type: 'strong', sortable: true, sub: (r) => CONTRACT_TYPE_LABEL[r.type] ?? r.type },
    { key: 'submarket', header: 'Submercado', value: (r) => SUBMARKET_LABEL[r.submarket] ?? r.submarket, hideBelow: 'md' },
    { key: 'monthlyVolumeMwh', header: 'Volume mensal', type: 'energy', sortable: true },
    { key: 'priceBrlMwh', header: 'Preço (R$/MWh)', type: 'money', sortable: true },
    {
      key: 'startDate',
      header: 'Vigência',
      type: 'date',
      sortable: true,
      sub: (r) => `até ${formatDate(r.endDate)}`,
    },
    { key: 'flexibilityPct', header: 'Flex.', type: 'percent', hideBelow: 'lg' },
    { key: 'totalValueBrl', header: 'Valor total', type: 'money', hideBelow: 'lg' },
    { key: 'status', header: 'Status', type: 'status', statusDomain: 'contract', sortable: true },
  ];

  resetPage(): void {
    this.query.update((q) => ({ ...q, page: 0 }));
  }

  open(c: ContractSummary): void {
    this.router.navigate(['/energia/contratos', c.id]);
  }
}
