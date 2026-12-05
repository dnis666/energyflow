import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { FormBuilder, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { MatSelectModule } from '@angular/material/select';
import { filter, switchMap } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { Page } from '../../core/api/api-client';
import { EnergyApi } from '../../core/api/energy.api';
import { FinancialApi, Invoice } from '../../core/api/financial.api';
import { competenceRange, currentCompetence, formatCompetence, formatEnergy, formatMoney, shiftCompetence } from '../../core/format/format';
import { Column, tableQuery } from '../../shared/ui/data-table';
import { Confirm, Toast } from '../../shared/ui/feedback';
import { SHARED } from '../../shared/shared';
import { INVOICE_KIND_LABEL, INVOICE_STATUSES, toApiDecimal } from './labels';

@Component({
  selector: 'ef-invoices-list',
  imports: [...SHARED, FormsModule, ReactiveFormsModule, MatSelectModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ef-page-header title="Faturamento" eyebrow="Financeiro" subtitle="Faturas de energia, encargos de atraso e parcelas de renegociação">
      @if (canWrite()) {
        <button header-actions type="button" class="ef-btn ef-btn--primary" (click)="openIssue()">Emitir fatura</button>
      }
    </ef-page-header>

    <section class="ef-panel">
      <div class="ef-panel__toolbar" role="search">
        <mat-select class="ef-compact-select w-status" aria-label="Status" [ngModel]="status()" (ngModelChange)="status.set($event); resetPage()">
          @for (s of statuses; track s.value) {
            <mat-option [value]="s.value">{{ s.label }}</mat-option>
          }
        </mat-select>
        <mat-select class="ef-compact-select w-kind" aria-label="Tipo de fatura" [ngModel]="kind()" (ngModelChange)="kind.set($event); resetPage()">
          <mat-option value="">Todos os tipos</mat-option>
          @for (k of kinds; track k[0]) {
            <mat-option [value]="k[0]">{{ k[1] }}</mat-option>
          }
        </mat-select>
        <mat-select class="ef-compact-select w-comp" aria-label="Competência" [ngModel]="competence()" (ngModelChange)="competence.set($event); resetPage()">
          <mat-option value="">Todas as competências</mat-option>
          @for (c of competences; track c) {
            <mat-option [value]="c">{{ fmtComp(c) }}</mat-option>
          }
        </mat-select>
        <label class="ef-field inline">
          <span class="ef-field__label">Vencimento de</span>
          <input class="ef-input" type="date" [ngModel]="dueFrom()" (ngModelChange)="dueFrom.set($event); resetPage()" />
        </label>
        <label class="ef-field inline">
          <span class="ef-field__label">até</span>
          <input class="ef-input" type="date" [ngModel]="dueTo()" (ngModelChange)="dueTo.set($event); resetPage()" />
        </label>
        <span class="count ef-muted">
          @if (invoices.hasValue()) {
            {{ invoices.value()?.total ?? 0 }} faturas
          }
        </span>
      </div>
      <ef-data-table [ref]="invoices" [columns]="columns" [(query)]="query" [clickable]="true" (rowClick)="open($event)" caption="Faturas" />
    </section>

    <ef-drawer [(open)]="issueOpen" title="Emitir fatura" eyebrow="Emissão manual">
      <form id="issue-form" [formGroup]="form" (ngSubmit)="submit()" class="ef-stack">
        <p class="ef-muted">Aplica as mesmas regras da emissão automática por medição: banda de flexibilidade, preço contratual e vencimento pelo prazo do contrato.</p>
        <div class="ef-field">
          <span class="ef-field__label">Contrato de venda</span>
          @if (contracts.error()) {
            <input class="ef-input mono" formControlName="contractId" placeholder="UUID do contrato" aria-label="Identificador do contrato" />
            <span class="ef-field__hint">Lista de contratos indisponível; informe o identificador.</span>
          } @else {
            <mat-select class="ef-compact-select" formControlName="contractId" aria-label="Contrato de venda" placeholder="Selecione">
              @for (c of contractOptions(); track c.id) {
                <mat-option [value]="c.id">{{ c.code }} · {{ c.counterpartyName }}</mat-option>
              }
            </mat-select>
          }
        </div>
        <div class="ef-field">
          <span class="ef-field__label">Competência</span>
          <mat-select class="ef-compact-select" formControlName="competence" aria-label="Competência da fatura">
            @for (c of competences; track c) {
              <mat-option [value]="c">{{ fmtComp(c) }}</mat-option>
            }
          </mat-select>
        </div>
        <label class="ef-field">
          <span class="ef-field__label">Volume faturável (MWh)</span>
          <input class="ef-input" inputmode="decimal" formControlName="billableMwh" placeholder="0,000" />
          @if (form.controls.billableMwh.touched && form.controls.billableMwh.invalid) {
            <span class="ef-field__error">Informe o volume com até 3 casas decimais.</span>
          }
        </label>
        <label class="ef-field">
          <span class="ef-field__label">Preço (R$/MWh)</span>
          <input class="ef-input" inputmode="decimal" formControlName="priceBrlMwh" placeholder="Preço do contrato" />
          <span class="ef-field__hint">Em branco usa o preço vigente do contrato.</span>
          @if (form.controls.priceBrlMwh.invalid) {
            <span class="ef-field__error">Valor com até 2 casas decimais.</span>
          }
        </label>
      </form>
      <ng-container drawer-actions>
        <button type="button" class="ef-btn ef-btn--ghost" (click)="issueOpen.set(false)">Cancelar</button>
        <button type="submit" form="issue-form" class="ef-btn ef-btn--primary" [disabled]="busy()">Emitir</button>
      </ng-container>
    </ef-drawer>
  `,
  styles: `
    .w-status { width: 180px; }
    .w-kind { width: 170px; }
    .w-comp { width: 190px; }
    .inline { display: flex; align-items: center; gap: 6px; }
    .inline .ef-input { width: 140px; }
    .count { margin-left: auto; font-size: var(--ef-text-sm); }
  `,
})
export class InvoicesList {
  private readonly api = inject(FinancialApi);
  private readonly energy = inject(EnergyApi);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  private readonly confirm = inject(Confirm);
  private readonly toast = inject(Toast);
  private readonly fb = inject(FormBuilder);

  protected readonly statuses = INVOICE_STATUSES;
  protected readonly kinds = Object.entries(INVOICE_KIND_LABEL);
  protected readonly competences = competenceRange(shiftCompetence(currentCompetence(), -36), currentCompetence()).reverse();
  protected readonly fmtComp = (c: string) => formatCompetence(c);
  protected readonly canWrite = computed(() => this.auth.can('financialWrite'));

  protected readonly status = signal('');
  protected readonly kind = signal('');
  protected readonly competence = signal('');
  protected readonly dueFrom = signal('');
  protected readonly dueTo = signal('');
  protected readonly query = signal(tableQuery(20, 'issueDate,desc'));

  protected readonly invoices = rxResource<Page<Invoice>, object>({
    params: () => ({
      ...this.query(),
      status: this.status(),
      kind: this.kind(),
      competence: this.competence(),
      dueFrom: this.dueFrom(),
      dueTo: this.dueTo(),
    }),
    stream: ({ params }) => this.api.invoices(params),
  });

  protected readonly issueOpen = signal(false);
  protected readonly busy = signal(false);
  protected readonly contracts = rxResource({
    params: () => (this.issueOpen() ? true : undefined),
    stream: () => this.energy.contracts({ type: 'SALE', status: 'ACTIVE', size: 200, sort: 'counterpartyName,asc' }),
  });
  protected readonly contractOptions = computed(() => (this.contracts.hasValue() ? (this.contracts.value()?.items ?? []) : []));

  protected readonly form = this.fb.nonNullable.group({
    contractId: ['', Validators.required],
    competence: [shiftCompetence(currentCompetence(), -1), Validators.required],
    billableMwh: ['', [Validators.required, Validators.pattern(/^\d{1,3}(\.\d{3})*(,\d{1,3})?$|^\d+([.,]\d{1,3})?$/)]],
    priceBrlMwh: ['', [Validators.pattern(/^\d+([.,]\d{1,2})?$/)]],
  });

  protected readonly columns: Column<Invoice>[] = [
    { key: 'number', header: 'Número', type: 'mono', sortable: true, sub: (r) => INVOICE_KIND_LABEL[r.kind] ?? r.kind },
    { key: 'customerName', header: 'Cliente', type: 'strong' },
    { key: 'competence', header: 'Competência', type: 'competence' },
    { key: 'issueDate', header: 'Emissão', type: 'date', sortable: true, hideBelow: 'lg' },
    { key: 'dueDate', header: 'Vencimento', type: 'date', sortable: true, tone: (r) => (r.status === 'OVERDUE' ? 'negative' : null) },
    { key: 'amount', header: 'Valor', type: 'money', sortable: true },
    { key: 'outstanding', header: 'Em aberto', type: 'money', tone: (r) => (r.status === 'OVERDUE' ? 'negative' : r.outstanding === '0.00' ? 'neutral' : null) },
    { key: 'status', header: 'Status', type: 'status', sortable: true },
  ];

  resetPage(): void {
    this.query.update((q) => ({ ...q, page: 0 }));
  }

  open(i: Invoice): void {
    this.router.navigate(['/financeiro/faturas', i.id]);
  }

  openIssue(): void {
    this.form.reset();
    this.issueOpen.set(true);
  }

  submit(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const v = this.form.getRawValue();
    const body = {
      contractId: v.contractId.trim(),
      competence: v.competence,
      billableMwh: toApiDecimal(v.billableMwh),
      priceBrlMwh: v.priceBrlMwh ? toApiDecimal(v.priceBrlMwh) : undefined,
    };
    const contract = this.contractOptions().find((c) => c.id === body.contractId);
    this.confirm
      .ask({
        title: 'Confirmar emissão',
        message: `Emitir fatura de ${formatEnergy(body.billableMwh)} para ${contract ? contract.counterpartyName : 'o contrato informado'}, competência ${formatCompetence(body.competence)}${body.priceBrlMwh ? ` a ${formatMoney(body.priceBrlMwh)}/MWh` : ''}? A emissão gera lançamento contábil e publica financial.invoice.issued.`,
        confirmLabel: 'Emitir fatura',
      })
      .pipe(
        filter(Boolean),
        switchMap(() => {
          this.busy.set(true);
          return this.api.issueInvoice(body);
        }),
      )
      .subscribe({
        next: (inv) => {
          this.busy.set(false);
          this.issueOpen.set(false);
          this.toast.success(`Fatura ${inv.number} emitida: ${formatMoney(inv.amount)}.`);
          this.invoices.reload();
          this.router.navigate(['/financeiro/faturas', inv.id]);
        },
        error: (e) => {
          this.busy.set(false);
          this.toast.error(e, 'Fatura não emitida');
        },
      });
  }
}
