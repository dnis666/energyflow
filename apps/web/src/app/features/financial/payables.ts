import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { FormBuilder, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatSelectModule } from '@angular/material/select';
import { filter, switchMap } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { Page } from '../../core/api/api-client';
import { EnergyApi } from '../../core/api/energy.api';
import { FinancialApi, SupplierBill } from '../../core/api/financial.api';
import { competenceRange, currentCompetence, formatCompetence, formatMoney, shiftCompetence } from '../../core/format/format';
import { Column, tableQuery } from '../../shared/ui/data-table';
import { Confirm, Toast } from '../../shared/ui/feedback';
import { SHARED } from '../../shared/shared';
import { toApiDecimal } from './labels';

const MONEY = /^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+([.,]\d{1,2})?$/;
const ENERGY = /^\d{1,3}(\.\d{3})*(,\d{1,3})?$|^\d+([.,]\d{1,3})?$/;

@Component({
  selector: 'ef-payables',
  imports: [...SHARED, FormsModule, ReactiveFormsModule, MatSelectModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ef-page-header title="Contas a pagar" eyebrow="Financeiro" subtitle="Faturas de fornecedores de energia (contratos de compra)">
      @if (canWrite()) {
        <button header-actions type="button" class="ef-btn ef-btn--primary" (click)="openBill()">Lançar fatura de fornecedor</button>
      }
    </ef-page-header>

    <section class="ef-panel">
      <div class="ef-panel__toolbar" role="search">
        <mat-select class="ef-compact-select w-status" aria-label="Status" [ngModel]="status()" (ngModelChange)="status.set($event); query.set(resetQuery())">
          <mat-option value="">Todos os status</mat-option>
          <mat-option value="OPEN">A pagar</mat-option>
          <mat-option value="PARTIALLY_PAID">Parcialmente pago</mat-option>
          <mat-option value="PAID">Pago</mat-option>
        </mat-select>
        <span class="count ef-muted">
          @if (bills.hasValue()) {
            {{ bills.value()?.total ?? 0 }} faturas de fornecedor
          }
        </span>
      </div>
      <ef-data-table [ref]="bills" [columns]="columns" [(query)]="query" [clickable]="canWrite()" (rowClick)="openPay($event)" caption="Contas a pagar" emptyTitle="Nenhuma conta a pagar" [emptyMessage]="null" />
    </section>

    <ef-drawer [(open)]="payOpen" title="Registrar pagamento" [eyebrow]="paying()?.supplierName ?? 'Fornecedor'">
      @if (paying(); as b) {
        <form id="pay-form" [formGroup]="payForm" (ngSubmit)="submitPay(b)" class="ef-stack">
          <dl class="ef-dl">
            <dt>Competência</dt>
            <dd>{{ b.competence | competence }}</dd>
            <dt>Vencimento</dt>
            <dd>{{ b.dueDate | dateBr }}</dd>
            <dt>Valor</dt>
            <dd class="num">{{ b.amount | money }}</dd>
            <dt>Em aberto</dt>
            <dd class="num">{{ b.outstanding | money }}</dd>
          </dl>
          <label class="ef-field">
            <span class="ef-field__label">Valor pago (R$)</span>
            <input class="ef-input" inputmode="decimal" formControlName="amount" placeholder="Saldo em aberto" />
            <span class="ef-field__hint">Em branco quita o saldo em aberto.</span>
            @if (payForm.controls.amount.invalid) {
              <span class="ef-field__error">Valor com até 2 casas decimais.</span>
            }
          </label>
          <label class="ef-field">
            <span class="ef-field__label">Data do pagamento</span>
            <input class="ef-input" type="date" formControlName="paidAt" />
            <span class="ef-field__hint">Em branco usa a data/hora atual.</span>
          </label>
        </form>
      }
      <ng-container drawer-actions>
        <button type="button" class="ef-btn ef-btn--ghost" (click)="payOpen.set(false)">Cancelar</button>
        <button type="submit" form="pay-form" class="ef-btn ef-btn--primary" [disabled]="busy()">Registrar pagamento</button>
      </ng-container>
    </ef-drawer>

    <ef-drawer [(open)]="billOpen" title="Lançar fatura de fornecedor" eyebrow="Contrato de compra">
      <form id="bill-form" [formGroup]="billForm" (ngSubmit)="submitBill()" class="ef-stack">
        <div class="ef-field">
          <span class="ef-field__label">Contrato de compra</span>
          @if (contracts.error()) {
            <input class="ef-input mono" formControlName="contractId" placeholder="UUID do contrato" aria-label="Identificador do contrato" />
            <span class="ef-field__hint">Lista de contratos indisponível; informe o identificador.</span>
          } @else {
            <mat-select class="ef-compact-select" formControlName="contractId" aria-label="Contrato de compra" placeholder="Selecione">
              @for (c of contractOptions(); track c.id) {
                <mat-option [value]="c.id">{{ c.code }} · {{ c.counterpartyName }}</mat-option>
              }
            </mat-select>
          }
        </div>
        <div class="ef-field">
          <span class="ef-field__label">Competência</span>
          <mat-select class="ef-compact-select" formControlName="competence" aria-label="Competência">
            @for (c of competences; track c) {
              <mat-option [value]="c">{{ fmtComp(c) }}</mat-option>
            }
          </mat-select>
        </div>
        <label class="ef-field">
          <span class="ef-field__label">Volume (MWh)</span>
          <input class="ef-input" inputmode="decimal" formControlName="volumeMwh" placeholder="Volume contratado" />
          @if (billForm.controls.volumeMwh.invalid) {
            <span class="ef-field__error">Até 3 casas decimais.</span>
          }
        </label>
        <label class="ef-field">
          <span class="ef-field__label">Valor (R$)</span>
          <input class="ef-input" inputmode="decimal" formControlName="amount" placeholder="Volume × preço do contrato" />
          @if (billForm.controls.amount.invalid) {
            <span class="ef-field__error">Até 2 casas decimais.</span>
          }
        </label>
        <label class="ef-field">
          <span class="ef-field__label">Vencimento</span>
          <input class="ef-input" type="date" formControlName="dueDate" />
          <span class="ef-field__hint">Campos em branco usam as condições do contrato.</span>
        </label>
      </form>
      <ng-container drawer-actions>
        <button type="button" class="ef-btn ef-btn--ghost" (click)="billOpen.set(false)">Cancelar</button>
        <button type="submit" form="bill-form" class="ef-btn ef-btn--primary" [disabled]="busy()">Lançar</button>
      </ng-container>
    </ef-drawer>
  `,
  styles: `
    .w-status { width: 200px; }
    .count { margin-left: auto; font-size: var(--ef-text-sm); }
  `,
})
export class PayablesPage {
  private readonly api = inject(FinancialApi);
  private readonly energy = inject(EnergyApi);
  private readonly auth = inject(AuthService);
  private readonly confirm = inject(Confirm);
  private readonly toast = inject(Toast);
  private readonly fb = inject(FormBuilder);

  protected readonly canWrite = computed(() => this.auth.can('financialWrite'));
  protected readonly busy = signal(false);
  protected readonly status = signal('');
  protected readonly resetQuery = () => ({ ...this.query(), page: 0 });
  protected readonly query = signal(tableQuery(20, 'dueDate,desc'));
  protected readonly competences = competenceRange(shiftCompetence(currentCompetence(), -24), currentCompetence()).reverse();
  protected readonly fmtComp = (c: string) => formatCompetence(c);

  protected readonly bills = rxResource<Page<SupplierBill>, object>({
    params: () => ({ ...this.query(), status: this.status() }),
    stream: ({ params }) => this.api.payables(params),
  });

  protected readonly columns: Column<SupplierBill>[] = [
    { key: 'supplierName', header: 'Fornecedor', type: 'strong' },
    { key: 'competence', header: 'Competência', type: 'competence', sortable: true },
    { key: 'issueDate', header: 'Emissão', type: 'date', hideBelow: 'lg' },
    { key: 'dueDate', header: 'Vencimento', type: 'date', sortable: true },
    { key: 'volumeMwh', header: 'Volume', type: 'energy', hideBelow: 'lg' },
    { key: 'amount', header: 'Valor', type: 'money', sortable: true },
    { key: 'outstanding', header: 'Em aberto', type: 'money', tone: (r) => (r.outstanding === '0.00' ? 'neutral' : null) },
    { key: 'status', header: 'Status', type: 'status', statusDomain: 'payable' },
  ];

  // --- pay ---
  protected readonly payOpen = signal(false);
  protected readonly paying = signal<SupplierBill | null>(null);
  protected readonly payForm = this.fb.nonNullable.group({ amount: ['', Validators.pattern(MONEY)], paidAt: [''] });

  openPay(b: SupplierBill): void {
    if (!this.canWrite()) return;
    if (b.status === 'PAID') {
      this.toast.success(`Fatura de ${b.supplierName} (${formatCompetence(b.competence)}) já está paga.`);
      return;
    }
    this.paying.set(b);
    this.payForm.reset({ amount: '', paidAt: '' });
    this.payOpen.set(true);
  }

  submitPay(b: SupplierBill): void {
    if (this.payForm.invalid) return;
    const v = this.payForm.getRawValue();
    const amount = v.amount ? toApiDecimal(v.amount) : undefined;
    const paidAt = v.paidAt ? new Date(`${v.paidAt}T12:00:00-03:00`).toISOString() : undefined;
    this.confirm
      .ask({
        title: 'Registrar pagamento a fornecedor',
        message: `Registrar pagamento de ${formatMoney(amount ?? b.outstanding)} a ${b.supplierName}, competência ${formatCompetence(b.competence)}? A baixa gera lançamento contábil.`,
        confirmLabel: 'Registrar pagamento',
      })
      .pipe(
        filter(Boolean),
        switchMap(() => {
          this.busy.set(true);
          return this.api.payBill(b.id, { amount, paidAt });
        }),
      )
      .subscribe({
        next: (r) => {
          this.busy.set(false);
          this.payOpen.set(false);
          this.toast.success(`Pagamento registrado. Total pago: ${formatMoney(r.paidAmount)} de ${formatMoney(r.amount)}.`);
          this.bills.reload();
        },
        error: (e) => {
          this.busy.set(false);
          this.toast.error(e, 'Pagamento não registrado');
        },
      });
  }

  // --- register bill ---
  protected readonly billOpen = signal(false);
  protected readonly contracts = rxResource({
    params: () => (this.billOpen() ? true : undefined),
    stream: () => this.energy.contracts({ type: 'PURCHASE', size: 200, sort: 'counterpartyName,asc' }),
  });
  protected readonly contractOptions = computed(() => (this.contracts.hasValue() ? (this.contracts.value()?.items ?? []) : []));
  protected readonly billForm = this.fb.nonNullable.group({
    contractId: ['', Validators.required],
    competence: [shiftCompetence(currentCompetence(), -1), Validators.required],
    volumeMwh: ['', Validators.pattern(ENERGY)],
    amount: ['', Validators.pattern(MONEY)],
    dueDate: [''],
  });

  openBill(): void {
    this.billForm.reset();
    this.billOpen.set(true);
  }

  submitBill(): void {
    if (this.billForm.invalid) {
      this.billForm.markAllAsTouched();
      return;
    }
    const v = this.billForm.getRawValue();
    const contract = this.contractOptions().find((c) => c.id === v.contractId);
    const body = {
      contractId: v.contractId.trim(),
      competence: v.competence,
      volumeMwh: v.volumeMwh ? toApiDecimal(v.volumeMwh) : undefined,
      amount: v.amount ? toApiDecimal(v.amount) : undefined,
      dueDate: v.dueDate || undefined,
    };
    this.confirm
      .ask({
        title: 'Lançar fatura de fornecedor',
        message: `Lançar a fatura de ${contract?.counterpartyName ?? 'fornecedor'} para a competência ${formatCompetence(body.competence)}${body.amount ? ` no valor de ${formatMoney(body.amount)}` : ' pelo valor do contrato'}?`,
        confirmLabel: 'Lançar',
      })
      .pipe(
        filter(Boolean),
        switchMap(() => {
          this.busy.set(true);
          return this.api.registerBill(body);
        }),
      )
      .subscribe({
        next: (r) => {
          this.busy.set(false);
          this.billOpen.set(false);
          this.toast.success(`Fatura de fornecedor lançada: ${formatMoney(r.amount)}, vencimento ${r.dueDate.split('-').reverse().join('/')}.`);
          this.bills.reload();
        },
        error: (e) => {
          this.busy.set(false);
          this.toast.error(e, 'Fatura não lançada');
        },
      });
  }
}
