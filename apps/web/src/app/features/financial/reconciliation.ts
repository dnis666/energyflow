import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { MatSelectModule } from '@angular/material/select';
import { filter, of, switchMap } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { Page } from '../../core/api/api-client';
import { FinancialApi, ProviderStatement, ReconciliationItem, ReconciliationReport, ReconciliationResult } from '../../core/api/financial.api';
import { formatDate } from '../../core/format/format';
import { Column, tableQuery } from '../../shared/ui/data-table';
import { Confirm, Toast } from '../../shared/ui/feedback';
import { SHARED } from '../../shared/shared';
import { RECON_RESULT_LABEL } from './labels';

const RESULTS: ReconciliationResult[] = ['MATCHED', 'AMOUNT_MISMATCH', 'MISSING_IN_LEDGER', 'MISSING_AT_PROVIDER'];

function isoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

@Component({
  selector: 'ef-reconciliation',
  imports: [...SHARED, FormsModule, MatSelectModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ef-page-header title="Conciliação" eyebrow="Financeiro" subtitle="Extratos do gateway de pagamento confrontados com as baixas registradas no razão">
      @if (canWrite()) {
        <button header-actions type="button" class="ef-btn ef-btn--primary" (click)="simOpen.set(true)">Conciliar período</button>
      }
    </ef-page-header>

    <div class="ef-stack">
      <section class="ef-panel">
        <header class="ef-panel__header">
          <div>
            <h2 class="ef-panel__title">Extratos importados</h2>
            <p class="ef-panel__subtitle">Selecione um extrato para ver o resultado da conciliação</p>
          </div>
        </header>
        <ef-data-table
          [ref]="statements"
          [columns]="statementColumns"
          [paginated]="false"
          maxHeight="320px"
          [clickable]="true"
          [selected]="selectedStatement()"
          (rowClick)="select($event.id)"
          caption="Extratos importados"
          emptyTitle="Nenhum extrato importado"
          [emptyMessage]="canWrite() ? 'Use “Conciliar período” para gerar o extrato simulado do gateway.' : null"
        />
      </section>

      @if (selectedId()) {
        <section class="ef-panel">
          <header class="ef-panel__header">
            <div>
              <h2 class="ef-panel__title">Resultado da conciliação</h2>
              <p class="ef-panel__subtitle">
                @if (report.hasValue() && report.value(); as r) {
                  {{ r.source }} · {{ r.periodFrom | dateBr }} a {{ r.periodTo | dateBr }} · importado em {{ r.importedAt | dateBr: true }}
                } @else {
                  Carregando extrato…
                }
              </p>
            </div>
            <mat-select class="ef-compact-select w-result" aria-label="Resultado" [ngModel]="result()" (ngModelChange)="result.set($event); query.set(firstPage())">
              <mat-option value="">Todos os resultados</mat-option>
              @for (r of results; track r) {
                <mat-option [value]="r">{{ label(r) }}</mat-option>
              }
            </mat-select>
          </header>
          @if (report.error()) {
            <div class="ef-panel__body"><ef-error-state [error]="report.error()" [compact]="true" /></div>
          } @else {
            <div class="ef-panel__body summary">
              @if (report.hasValue() && report.value(); as r) {
                @for (k of results; track k) {
                  <button type="button" class="chip" [class.active]="result() === k" (click)="result.set(result() === k ? '' : k); query.set(firstPage())">
                    <ef-status-badge [status]="k" />
                    <strong class="num">{{ r.summary[k] ?? 0 }}</strong>
                  </button>
                }
              } @else {
                <ef-skeleton kind="list" [rows]="1" />
              }
            </div>
            <ef-data-table [ref]="items" [columns]="itemColumns" [(query)]="query" caption="Itens conciliados" trackBy="_" emptyTitle="Nenhum item com este resultado" [emptyMessage]="null" />
          }
        </section>
      }
    </div>

    <ef-drawer [(open)]="simOpen" title="Conciliar período" eyebrow="Gateway de pagamento (simulado)">
      <div class="ef-stack">
        <p class="ef-muted">O gateway simulado gera o extrato do período a partir das cobranças e pagamentos, e o serviço confronta cada linha com as baixas do razão.</p>
        <div class="row">
          <label class="ef-field">
            <span class="ef-field__label">De</span>
            <input class="ef-input" type="date" [(ngModel)]="simFrom" [max]="simTo" />
          </label>
          <label class="ef-field">
            <span class="ef-field__label">Até</span>
            <input class="ef-input" type="date" [(ngModel)]="simTo" [min]="simFrom" [max]="today" />
          </label>
        </div>
        @if (simError()) {
          <p class="ef-field__error">{{ simError() }}</p>
        }
      </div>
      <ng-container drawer-actions>
        <button type="button" class="ef-btn ef-btn--ghost" (click)="simOpen.set(false)">Cancelar</button>
        <button type="button" class="ef-btn ef-btn--primary" [disabled]="busy()" (click)="simulate()">Conciliar</button>
      </ng-container>
    </ef-drawer>
  `,
  styles: `
    .w-result { width: 210px; }
    .summary { display: flex; flex-wrap: wrap; gap: var(--ef-space-2); padding-bottom: 0; }
    .chip { display: inline-flex; align-items: center; gap: var(--ef-space-2); padding: 6px 10px; border: 1px solid var(--ef-color-border); border-radius: var(--ef-radius-md); background: transparent; color: inherit; cursor: pointer; font: inherit; }
    .chip.active { border-color: var(--ef-color-accent); box-shadow: inset 0 0 0 1px var(--ef-color-accent); }
    .chip:focus-visible { outline: 2px solid var(--ef-color-accent); outline-offset: 2px; }
    .row { display: grid; grid-template-columns: 1fr 1fr; gap: var(--ef-space-3); }
  `,
})
export class ReconciliationPage {
  private readonly api = inject(FinancialApi);
  private readonly auth = inject(AuthService);
  private readonly confirm = inject(Confirm);
  private readonly toast = inject(Toast);

  protected readonly canWrite = computed(() => this.auth.can('financialWrite'));
  protected readonly results = RESULTS;
  protected readonly label = (r: string) => RECON_RESULT_LABEL[r] ?? r;
  protected readonly busy = signal(false);
  protected readonly today = isoDate(new Date());

  protected readonly statements = rxResource({ stream: () => this.api.statements() });
  protected readonly selectedId = signal<string | null>(null);
  protected readonly selectedStatement = computed(() => {
    const id = this.selectedId();
    return this.statements.hasValue() ? (this.statements.value()?.items.find((s) => s.id === id) ?? null) : null;
  });

  protected readonly result = signal<'' | ReconciliationResult>('');
  protected readonly query = signal(tableQuery(20));
  protected readonly firstPage = () => ({ ...this.query(), page: 0 });

  protected readonly report = rxResource<ReconciliationReport, { id: string; page: number; size: number; result: string } | undefined>({
    params: () => {
      const id = this.selectedId();
      if (!id) return undefined;
      const q = this.query();
      return { id, page: q.page, size: q.size, result: this.result() };
    },
    stream: ({ params }) => this.api.statement(params.id, { page: params.page, size: params.size, result: params.result || undefined }),
  });

  /** Items page of the loaded report; no extra request. */
  protected readonly items = rxResource<Page<ReconciliationItem>, ReconciliationReport | undefined>({
    params: () => (this.report.hasValue() ? this.report.value() : undefined),
    stream: ({ params }) => of(params.items),
  });

  protected readonly statementColumns: Column<ProviderStatement>[] = [
    { key: 'periodFrom', header: 'Período', value: (r) => `${formatDate(r.periodFrom)} a ${formatDate(r.periodTo)}` },
    { key: 'source', header: 'Origem' },
    { key: 'items', header: 'Linhas', type: 'integer' },
    { key: 'discrepancies', header: 'Divergências', type: 'integer', tone: (r) => (r.discrepancies > 0 ? 'negative' : 'positive') },
    { key: 'importedBy', header: 'Importado por', hideBelow: 'lg' },
    { key: 'importedAt', header: 'Importado em', type: 'datetime' },
  ];

  protected readonly itemColumns: Column<ReconciliationItem>[] = [
    { key: 'result', header: 'Resultado', type: 'status' },
    { key: 'providerReference', header: 'Referência no gateway', type: 'mono' },
    { key: 'paymentId', header: 'Pagamento no razão', type: 'mono', value: (r) => (r.paymentId ? r.paymentId.slice(0, 8) : '—'), hideBelow: 'lg' },
    { key: 'ledgerAmount', header: 'Valor no razão', type: 'money' },
    { key: 'providerAmount', header: 'Valor no extrato', type: 'money', tone: (r) => (r.result === 'AMOUNT_MISMATCH' ? 'negative' : null) },
  ];

  // --- simulate ---
  protected readonly simOpen = signal(false);
  protected readonly simError = signal<string | null>(null);
  protected simFrom = isoDate(new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1));
  protected simTo = isoDate(new Date(new Date().getFullYear(), new Date().getMonth(), 0));

  select(id: string): void {
    if (this.selectedId() !== id) {
      this.result.set('');
      this.query.set({ ...this.query(), page: 0 });
    }
    this.selectedId.set(id);
  }

  simulate(): void {
    if (!this.simFrom || !this.simTo || this.simFrom > this.simTo) {
      this.simError.set('Informe um período válido (início anterior ou igual ao fim).');
      return;
    }
    this.simError.set(null);
    const from = this.simFrom;
    const to = this.simTo;
    this.confirm
      .ask({ title: 'Conciliar período', message: `Gerar o extrato do gateway de ${formatDate(from)} a ${formatDate(to)} e conciliar com o razão?`, confirmLabel: 'Conciliar' })
      .pipe(
        filter(Boolean),
        switchMap(() => {
          this.busy.set(true);
          return this.api.simulateStatement(from, to);
        }),
      )
      .subscribe({
        next: (r) => {
          this.busy.set(false);
          this.simOpen.set(false);
          const divergent = (r.summary.AMOUNT_MISMATCH ?? 0) + (r.summary.MISSING_IN_LEDGER ?? 0) + (r.summary.MISSING_AT_PROVIDER ?? 0);
          this.toast.success(divergent ? `Conciliação concluída com ${divergent} divergência(s).` : 'Conciliação concluída sem divergências.');
          this.statements.reload();
          this.select(r.statementId);
        },
        error: (e) => {
          this.busy.set(false);
          this.toast.error(e, 'Conciliação não executada');
        },
      });
  }
}
