import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { MatSelectModule } from '@angular/material/select';
import { filter, switchMap } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { FinancialApi, InvoiceCharge, InvoiceDetail, InvoiceItem, InvoicePayment, PaymentAttempt } from '../../core/api/financial.api';
import { formatMoney } from '../../core/format/format';
import { Column } from '../../shared/ui/data-table';
import { Confirm, Toast } from '../../shared/ui/feedback';
import { SHARED } from '../../shared/shared';
import { INVOICE_KIND_LABEL, METHOD_LABEL, toApiDecimal } from './labels';

const SOURCE_LABEL: Record<string, string> = { EVENT: 'Medição (automática)', MANUAL: 'Emissão manual', SYSTEM: 'Sistema (parcelamento)', SEED: 'Carga inicial' };
const OPEN_STATUSES = ['OPEN', 'PARTIALLY_PAID', 'OVERDUE'];

@Component({
  selector: 'ef-invoice-detail',
  imports: [...SHARED, RouterLink, ReactiveFormsModule, MatSelectModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <nav class="crumbs" aria-label="Trilha de navegação">
      <a routerLink="/financeiro/faturas">Faturamento</a>
      <span aria-hidden="true">/</span>
      <span aria-current="page">{{ inv()?.number ?? '…' }}</span>
    </nav>

    <ef-async [ref]="detail" skeleton="detail" [rows]="8">
      <ng-template [efReady]="detail" let-d>
        <ef-page-header
          [title]="d.invoice.customerName ?? 'Cliente'"
          [eyebrow]="'Fatura ' + d.invoice.number + ' · ' + kind(d.invoice.kind)"
          [subtitle]="d.invoice.competence ? 'Competência ' + (d.invoice.competence | competence) : 'Sem competência'"
        >
          <div header-actions class="actions">
            <ef-status-badge [status]="d.invoice.status" />
            @if (actionable()) {
              <button type="button" class="ef-btn ef-btn--secondary" [disabled]="busy()" (click)="chargeOpen.set(true)">Gerar cobrança</button>
              <button type="button" class="ef-btn ef-btn--primary" [disabled]="busy()" (click)="openPayment(d)">Registrar pagamento</button>
            }
          </div>
        </ef-page-header>

        <div class="ef-stack">
          <div class="ef-kpi-row">
            <ef-kpi label="Valor" [value]="m(d.invoice.amount)" />
            <ef-kpi label="Pago" [value]="m(d.invoice.paidAmount)" [tone]="d.invoice.paidAmount !== '0.00' ? 'positive' : 'neutral'" />
            <ef-kpi label="Em aberto" [value]="m(d.invoice.outstanding)" [tone]="d.invoice.status === 'OVERDUE' ? 'negative' : 'neutral'" />
            <ef-kpi label="Vencimento" [value]="d.invoice.dueDate | dateBr" [hint]="'Emitida em ' + (d.invoice.issueDate | dateBr)" />
          </div>

          <div class="ef-grid-main-side">
            <section class="ef-panel">
              <header class="ef-panel__header"><h2 class="ef-panel__title">Itens da fatura</h2></header>
              <ef-data-table [rows]="d.items" [columns]="itemColumns" [paginated]="false" caption="Itens da fatura" trackBy="_" emptyTitle="Fatura sem itens" [emptyMessage]="null" />
            </section>
            <section class="ef-panel">
              <header class="ef-panel__header"><h2 class="ef-panel__title">Dados da fatura</h2></header>
              <div class="ef-panel__body">
                <dl class="ef-dl">
                  <dt>Origem</dt>
                  <dd>{{ sourceLabel(d.invoice.source) }}</dd>
                  <dt>Contrato</dt>
                  <dd>
                    @if (d.invoice.contractId) {
                      <a [routerLink]="['/energia/contratos', d.invoice.contractId]">Abrir contrato</a>
                    } @else {
                      —
                    }
                  </dd>
                  @if (d.invoice.installmentNumber) {
                    <dt>Parcela</dt>
                    <dd>nº {{ d.invoice.installmentNumber }} do parcelamento</dd>
                  }
                  <dt>Versão</dt>
                  <dd>{{ d.invoice.version }}</dd>
                </dl>
                @if (d.invoice.status === 'OVERDUE') {
                  <h3 class="sub">Encargos de atraso</h3>
                  @if (lateFee.hasValue() && lateFee.value(); as f) {
                    <dl class="ef-dl">
                      <dt>Dias de atraso</dt>
                      <dd>{{ f.daysLate }}</dd>
                      <dt>Multa</dt>
                      <dd class="num">{{ f.fine | money }}</dd>
                      <dt>Juros</dt>
                      <dd class="num">{{ f.interest | money }}</dd>
                      <dt>Total atualizado</dt>
                      <dd class="num ef-negative">{{ f.total | money }}</dd>
                    </dl>
                    <p class="ef-muted rule">{{ f.rule }}</p>
                  } @else if (lateFee.error()) {
                    <ef-error-state [error]="lateFee.error()" [compact]="true" />
                  } @else {
                    <ef-skeleton kind="list" [rows]="3" />
                  }
                }
              </div>
            </section>
          </div>

          <section class="ef-panel">
            <header class="ef-panel__header">
              <div>
                <h2 class="ef-panel__title">Pagamentos</h2>
                <p class="ef-panel__subtitle">Baixas registradas via gateway ou manualmente</p>
              </div>
            </header>
            <ef-data-table [rows]="d.payments" [columns]="paymentColumns" [paginated]="false" caption="Pagamentos" trackBy="id" emptyTitle="Nenhum pagamento registrado" [emptyMessage]="null" />
          </section>

          <div class="ef-grid-2">
            <section class="ef-panel">
              <header class="ef-panel__header"><h2 class="ef-panel__title">Cobranças</h2></header>
              <ef-data-table [rows]="d.charges" [columns]="chargeColumns" [paginated]="false" caption="Cobranças" trackBy="id" emptyTitle="Nenhuma cobrança gerada" [emptyMessage]="null" />
            </section>
            <section class="ef-panel">
              <header class="ef-panel__header"><h2 class="ef-panel__title">Tentativas de pagamento</h2></header>
              <ef-data-table [rows]="d.attempts" [columns]="attemptColumns" [paginated]="false" caption="Tentativas de pagamento" trackBy="id" emptyTitle="Nenhuma tentativa registrada" [emptyMessage]="null" />
            </section>
          </div>
        </div>
      </ng-template>
    </ef-async>

    <ef-drawer [(open)]="chargeOpen" title="Gerar cobrança" eyebrow="Gateway de pagamento (simulado)">
      <form id="charge-form" [formGroup]="chargeForm" (ngSubmit)="submitCharge()" class="ef-stack">
        <div class="ef-field">
          <span class="ef-field__label">Meio</span>
          <mat-select class="ef-compact-select" formControlName="method" aria-label="Meio de cobrança">
            <mat-option value="PIX">PIX</mat-option>
            <mat-option value="BOLETO">Boleto</mat-option>
          </mat-select>
        </div>
        <label class="ef-field">
          <span class="ef-field__label">Valor (R$)</span>
          <input class="ef-input" inputmode="decimal" formControlName="amount" [placeholder]="'Saldo em aberto: ' + m(inv()?.outstanding)" />
          <span class="ef-field__hint">Em branco cobra o saldo em aberto.</span>
          @if (chargeForm.controls.amount.invalid) {
            <span class="ef-field__error">Valor com até 2 casas decimais.</span>
          }
        </label>
      </form>
      <ng-container drawer-actions>
        <button type="button" class="ef-btn ef-btn--ghost" (click)="chargeOpen.set(false)">Cancelar</button>
        <button type="submit" form="charge-form" class="ef-btn ef-btn--primary" [disabled]="busy()">Gerar cobrança</button>
      </ng-container>
    </ef-drawer>

    <ef-drawer [(open)]="paymentOpen" title="Registrar pagamento" eyebrow="Baixa manual">
      <form id="payment-form" [formGroup]="paymentForm" (ngSubmit)="submitPayment()" class="ef-stack">
        <label class="ef-field">
          <span class="ef-field__label">Valor recebido (R$)</span>
          <input class="ef-input" inputmode="decimal" formControlName="amount" />
          @if (paymentForm.controls.amount.touched && paymentForm.controls.amount.invalid) {
            <span class="ef-field__error">Informe o valor com até 2 casas decimais.</span>
          }
        </label>
        <div class="ef-field">
          <span class="ef-field__label">Meio</span>
          <mat-select class="ef-compact-select" formControlName="method" aria-label="Meio de pagamento">
            <mat-option value="PIX">PIX</mat-option>
            <mat-option value="BOLETO">Boleto</mat-option>
            <mat-option value="TED">TED</mat-option>
          </mat-select>
        </div>
        <label class="ef-field">
          <span class="ef-field__label">Data do pagamento</span>
          <input class="ef-input" type="date" formControlName="paidAt" />
          <span class="ef-field__hint">Em branco usa a data/hora atual.</span>
        </label>
        <label class="ef-field">
          <span class="ef-field__label">Referência</span>
          <input class="ef-input" formControlName="reference" maxlength="80" placeholder="Identificador do comprovante" />
        </label>
      </form>
      <ng-container drawer-actions>
        <button type="button" class="ef-btn ef-btn--ghost" (click)="paymentOpen.set(false)">Cancelar</button>
        <button type="submit" form="payment-form" class="ef-btn ef-btn--primary" [disabled]="busy()">Registrar</button>
      </ng-container>
    </ef-drawer>
  `,
  styles: `
    .crumbs { display: flex; gap: 6px; font-size: var(--ef-text-sm); color: var(--ef-color-text-muted); margin-bottom: var(--ef-space-2); }
    .crumbs a { color: var(--ef-color-text-secondary); text-decoration: none; }
    .crumbs a:hover { text-decoration: underline; }
    .actions { display: flex; align-items: center; gap: var(--ef-space-2); }
    .sub { font-size: var(--ef-text-md); font-weight: var(--ef-weight-semibold); margin: var(--ef-space-4) 0 var(--ef-space-2); }
    .rule { font-size: var(--ef-text-sm); margin-top: var(--ef-space-2); }
  `,
})
export class InvoiceDetailPage {
  readonly id = input.required<string>();

  private readonly api = inject(FinancialApi);
  private readonly auth = inject(AuthService);
  private readonly confirm = inject(Confirm);
  private readonly toast = inject(Toast);
  private readonly fb = inject(FormBuilder);

  protected readonly detail = rxResource({ params: () => this.id(), stream: ({ params }) => this.api.invoice(params) });
  protected readonly inv = computed(() => (this.detail.hasValue() ? (this.detail.value()?.invoice ?? null) : null));
  protected readonly lateFee = rxResource({
    params: () => (this.inv()?.status === 'OVERDUE' ? this.inv()!.id : undefined),
    stream: ({ params }) => this.api.lateFee(params),
  });

  protected readonly actionable = computed(() => {
    const i = this.inv();
    return !!i && OPEN_STATUSES.includes(i.status) && this.auth.can('financialWrite');
  });

  protected readonly busy = signal(false);
  protected readonly chargeOpen = signal(false);
  protected readonly paymentOpen = signal(false);
  protected readonly m = formatMoney;
  protected readonly kind = (k: string) => INVOICE_KIND_LABEL[k] ?? k;
  protected readonly sourceLabel = (s: string) => SOURCE_LABEL[s] ?? s;

  private static readonly MONEY = /^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+([.,]\d{1,2})?$/;

  protected readonly chargeForm = this.fb.nonNullable.group({
    method: ['PIX' as 'PIX' | 'BOLETO', Validators.required],
    amount: ['', Validators.pattern(InvoiceDetailPage.MONEY)],
  });

  protected readonly paymentForm = this.fb.nonNullable.group({
    amount: ['', [Validators.required, Validators.pattern(InvoiceDetailPage.MONEY)]],
    method: ['PIX' as 'PIX' | 'BOLETO' | 'TED', Validators.required],
    paidAt: [''],
    reference: [''],
  });

  protected readonly itemColumns: Column<InvoiceItem>[] = [
    { key: 'description', header: 'Descrição' },
    { key: 'quantityMwh', header: 'Quantidade', type: 'energy' },
    { key: 'unitPriceBrlMwh', header: 'Preço unitário', type: 'money', hideBelow: 'lg' },
    { key: 'amount', header: 'Valor', type: 'money' },
  ];

  protected readonly paymentColumns: Column<InvoicePayment>[] = [
    { key: 'paidAt', header: 'Pago em', type: 'datetime' },
    { key: 'method', header: 'Meio', value: (r) => METHOD_LABEL[r.method] ?? r.method },
    { key: 'amount', header: 'Valor', type: 'money' },
    { key: 'feeAmount', header: 'Tarifa', type: 'money', hideBelow: 'lg' },
    { key: 'providerReference', header: 'Referência', type: 'mono', hideBelow: 'lg' },
    { key: 'reconciled', header: 'Conciliado', align: 'center', value: (r) => (r.reconciled ? 'Sim' : 'Não'), tone: (r) => (r.reconciled ? 'positive' : 'warning') },
  ];

  protected readonly chargeColumns: Column<InvoiceCharge>[] = [
    { key: 'createdAt', header: 'Criada em', type: 'datetime' },
    { key: 'method', header: 'Meio', value: (r) => METHOD_LABEL[r.method] ?? r.method },
    { key: 'amount', header: 'Valor', type: 'money' },
    { key: 'status', header: 'Status', type: 'status', statusDomain: 'payment', sub: (r) => r.failureReason ?? '' },
  ];

  protected readonly attemptColumns: Column<PaymentAttempt>[] = [
    { key: 'attemptedAt', header: 'Data', type: 'datetime' },
    { key: 'method', header: 'Meio', value: (r) => METHOD_LABEL[r.method] ?? r.method },
    { key: 'amount', header: 'Valor', type: 'money' },
    { key: 'status', header: 'Status', type: 'status', statusDomain: 'payment', sub: (r) => r.failureReason ?? '' },
  ];

  openPayment(d: InvoiceDetail): void {
    this.paymentForm.reset({ amount: formatMoney(d.invoice.outstanding).replace(/[^\d.,]/g, ''), method: 'PIX', paidAt: '', reference: '' });
    this.paymentOpen.set(true);
  }

  submitCharge(): void {
    const i = this.inv();
    if (!i || this.chargeForm.invalid) return;
    const v = this.chargeForm.getRawValue();
    const amount = v.amount ? toApiDecimal(v.amount) : undefined;
    this.confirm
      .ask({
        title: 'Gerar cobrança',
        message: `Gerar cobrança ${METHOD_LABEL[v.method]} de ${formatMoney(amount ?? i.outstanding)} para a fatura ${i.number}?`,
        confirmLabel: 'Gerar cobrança',
      })
      .pipe(
        filter(Boolean),
        switchMap(() => {
          this.busy.set(true);
          return this.api.createCharge(i.id, { method: v.method, amount });
        }),
      )
      .subscribe({
        next: (c) => {
          this.busy.set(false);
          this.chargeOpen.set(false);
          this.toast.success(c.status === 'FAILED' ? `Cobrança recusada pelo gateway: ${c.failureReason ?? 'sem motivo informado'}.` : `Cobrança ${METHOD_LABEL[c.method]} gerada: ${formatMoney(c.amount)}.`);
          this.detail.reload();
        },
        error: (e) => {
          this.busy.set(false);
          this.toast.error(e, 'Cobrança não gerada');
        },
      });
  }

  submitPayment(): void {
    const i = this.inv();
    if (!i) return;
    if (this.paymentForm.invalid) {
      this.paymentForm.markAllAsTouched();
      return;
    }
    const v = this.paymentForm.getRawValue();
    const body = {
      amount: toApiDecimal(v.amount),
      method: v.method,
      paidAt: v.paidAt ? new Date(`${v.paidAt}T12:00:00-03:00`).toISOString() : undefined,
      reference: v.reference.trim() || undefined,
    };
    this.confirm
      .ask({
        title: 'Registrar pagamento',
        message: `Registrar recebimento de ${formatMoney(body.amount)} via ${METHOD_LABEL[body.method]} na fatura ${i.number}? A baixa gera lançamento contábil e não pode ser desfeita pela interface.`,
        confirmLabel: 'Registrar pagamento',
      })
      .pipe(
        filter(Boolean),
        switchMap(() => {
          this.busy.set(true);
          return this.api.registerPayment(i.id, body);
        }),
      )
      .subscribe({
        next: (r) => {
          this.busy.set(false);
          this.paymentOpen.set(false);
          this.toast.success(`Pagamento de ${formatMoney(r.amount)} registrado. Fatura agora: ${r.invoiceStatus === 'PAID' ? 'paga' : 'parcialmente paga'}.`);
          this.detail.reload();
        },
        error: (e) => {
          this.busy.set(false);
          this.toast.error(e, 'Pagamento não registrado');
        },
      });
  }
}
