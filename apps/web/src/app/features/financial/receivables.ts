import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { filter, switchMap } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { Page } from '../../core/api/api-client';
import { AgingCode, FinancialApi, Invoice } from '../../core/api/financial.api';
import { axisMoney, axisTooltip, valueMoney } from '../../core/format/chart-format';
import { formatMoney, formatMoneyCompact, toChartNumber } from '../../core/format/format';
import { ThemeService } from '../../core/theme/theme.service';
import { Column, tableQuery } from '../../shared/ui/data-table';
import { Confirm, Toast } from '../../shared/ui/feedback';
import { SHARED } from '../../shared/shared';

const BUCKET_LABEL: Record<AgingCode, string> = {
  NOT_DUE: 'A vencer',
  DAYS_0_30: '1 a 30 dias',
  DAYS_31_60: '31 a 60 dias',
  DAYS_61_90: '61 a 90 dias',
  DAYS_90_PLUS: 'Acima de 90 dias',
};

function isoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

@Component({
  selector: 'ef-receivables',
  imports: [...SHARED, FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ef-page-header title="Contas a receber" eyebrow="Financeiro" subtitle="Aging da carteira, faturas vencidas e renegociação por parcelamento">
      @if (canWrite()) {
        <button header-actions type="button" class="ef-btn ef-btn--secondary" [disabled]="busy()" (click)="scan()">Atualizar vencidos</button>
      }
    </ef-page-header>

    <div class="ef-stack">
      <ef-async [ref]="aging" skeleton="kpis" [rows]="5" [isEmpty]="noBuckets">
        <ng-template [efReady]="aging" let-a>
          <div class="ef-kpi-row">
            @for (b of a.buckets; track b.code) {
              <ef-kpi
                [label]="bucket(b.code, b.bucket)"
                [value]="mc(b.outstanding)"
                [exact]="m(b.outstanding)"
                [hint]="b.count + (b.count === 1 ? ' fatura' : ' faturas')"
                [tone]="b.code === 'NOT_DUE' ? 'neutral' : b.count > 0 ? (b.code === 'DAYS_0_30' ? 'warning' : 'negative') : 'neutral'"
              />
            }
          </div>
        </ng-template>
      </ef-async>

      <div class="ef-grid-main-side">
        <ef-chart-panel
          title="Aging da carteira"
          [subtitle]="aging.hasValue() ? 'Saldo em aberto por faixa · referência ' + (aging.value()!.asOf | dateBr) : 'Saldo em aberto por faixa'"
          [options]="agingChart()"
          [loading]="aging.isLoading() && !aging.hasValue()"
          [error]="aging.error()"
          [compactError]="true"
          [empty]="aging.hasValue() && !aging.value()!.buckets.length"
          [height]="260"
        />
        <section class="ef-panel">
          <header class="ef-panel__header"><h2 class="ef-panel__title">Política de renegociação</h2></header>
          <div class="ef-panel__body ef-muted note">
            <p>Faturas vencidas de um mesmo cliente podem ser consolidadas em um parcelamento de 1 a 36 parcelas.</p>
            <p>As faturas originais passam a <strong>Renegociada</strong> e as parcelas são emitidas como novas faturas do tipo Parcela, com encargos de atraso opcionais incorporados ao principal.</p>
            @if (!canWrite()) {
              <p>Seu perfil tem acesso somente leitura.</p>
            }
          </div>
        </section>
      </div>

      <section class="ef-panel">
        <header class="ef-panel__header">
          <div>
            <h2 class="ef-panel__title">Faturas vencidas</h2>
            <p class="ef-panel__subtitle">{{ canWrite() ? 'Selecione uma fatura para renegociar as pendências do cliente' : 'Ordenadas pelo vencimento mais antigo' }}</p>
          </div>
        </header>
        <ef-data-table [ref]="overdue" [columns]="overdueColumns" [(query)]="overdueQuery" [clickable]="true" (rowClick)="rowClick($event)" caption="Faturas vencidas" emptyTitle="Nenhuma fatura vencida" [emptyMessage]="null" />
      </section>

      <section class="ef-panel">
        <header class="ef-panel__header">
          <div>
            <h2 class="ef-panel__title">Parcelas de renegociação</h2>
            <p class="ef-panel__subtitle">Faturas emitidas a partir de planos de parcelamento</p>
          </div>
        </header>
        <ef-data-table [ref]="installments" [columns]="installmentColumns" [(query)]="installmentQuery" [clickable]="true" (rowClick)="open($event)" caption="Parcelas de renegociação" emptyTitle="Nenhum parcelamento emitido" [emptyMessage]="null" />
      </section>
    </div>

    <ef-drawer [(open)]="planOpen" title="Renegociar pendências" [eyebrow]="planCustomer() ?? 'Parcelamento'" width="600px">
      <div class="ef-stack">
        <fieldset class="invoices">
          <legend class="ef-field__label">Faturas vencidas do cliente</legend>
          @if (customerOverdue.error()) {
            <ef-error-state [error]="customerOverdue.error()" [compact]="true" />
          } @else if (!customerOverdue.hasValue()) {
            <ef-skeleton kind="list" [rows]="3" />
          } @else {
            @for (i of customerOverdue.value()!.items; track i.id) {
              <label class="inv">
                <input type="checkbox" [checked]="selected().has(i.id)" (change)="toggle(i.id)" />
                <span class="mono">{{ i.number }}</span>
                <span class="ef-muted">venc. {{ i.dueDate | dateBr }}</span>
                <span class="num">{{ i.outstanding | money }}</span>
              </label>
            } @empty {
              <p class="ef-muted">Nenhuma fatura vencida para este cliente.</p>
            }
          }
        </fieldset>
        <p class="sum">
          <span>Principal selecionado</span>
          <strong class="num">{{ selectedTotal() }}</strong>
        </p>
        <div class="row">
          <label class="ef-field">
            <span class="ef-field__label">Parcelas</span>
            <input class="ef-input" type="number" min="1" max="36" step="1" [(ngModel)]="installmentsCount" />
          </label>
          <label class="ef-field">
            <span class="ef-field__label">Primeiro vencimento</span>
            <input class="ef-input" type="date" [min]="today" [(ngModel)]="firstDueDate" />
          </label>
        </div>
        <label class="check">
          <input type="checkbox" [(ngModel)]="includeLateFees" />
          Incorporar multa e juros de atraso ao principal
        </label>
        @if (planError()) {
          <p class="ef-field__error">{{ planError() }}</p>
        }
      </div>
      <ng-container drawer-actions>
        <button type="button" class="ef-btn ef-btn--ghost" (click)="planOpen.set(false)">Cancelar</button>
        <button type="button" class="ef-btn ef-btn--primary" [disabled]="busy() || !selected().size" (click)="createPlan()">Criar parcelamento</button>
      </ng-container>
    </ef-drawer>
  `,
  styles: `
    .note p { margin: 0 0 var(--ef-space-3); font-size: var(--ef-text-md); line-height: 1.5; }
    .invoices { border: 1px solid var(--ef-color-border); border-radius: var(--ef-radius-md); padding: var(--ef-space-3); margin: 0; max-height: 280px; overflow: auto; }
    .inv { display: grid; grid-template-columns: auto 1fr auto auto; gap: var(--ef-space-3); align-items: center; padding: 6px 0; font-size: var(--ef-text-md); }
    .inv .num { text-align: right; min-width: 110px; }
    .sum { display: flex; justify-content: space-between; margin: 0; font-size: var(--ef-text-md); }
    .row { display: grid; grid-template-columns: 1fr 1fr; gap: var(--ef-space-3); }
    .check { display: flex; gap: var(--ef-space-2); align-items: center; font-size: var(--ef-text-md); }
  `,
})
export class ReceivablesPage {
  private readonly api = inject(FinancialApi);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly theme = inject(ThemeService);
  private readonly confirm = inject(Confirm);
  private readonly toast = inject(Toast);

  protected readonly canWrite = computed(() => this.auth.can('financialWrite'));
  protected readonly busy = signal(false);
  protected readonly m = formatMoney;
  protected readonly mc = formatMoneyCompact;
  protected readonly bucket = (code: AgingCode, fallback: string) => BUCKET_LABEL[code] ?? fallback;
  protected readonly noBuckets = (a: { buckets: unknown[] }) => !a.buckets.length;
  protected readonly today = isoDate(new Date());

  protected readonly aging = rxResource({ stream: () => this.api.aging() });

  protected readonly overdueQuery = signal(tableQuery(10, 'dueDate,asc'));
  protected readonly overdue = rxResource<Page<Invoice>, object>({
    params: () => ({ ...this.overdueQuery(), status: 'OVERDUE' }),
    stream: ({ params }) => this.api.invoices(params),
  });

  protected readonly installmentQuery = signal(tableQuery(10, 'dueDate,asc'));
  protected readonly installments = rxResource<Page<Invoice>, object>({
    params: () => ({ ...this.installmentQuery(), kind: 'INSTALLMENT' }),
    stream: ({ params }) => this.api.invoices(params),
  });

  protected readonly overdueColumns: Column<Invoice>[] = [
    { key: 'number', header: 'Número', type: 'mono', sortable: true },
    { key: 'customerName', header: 'Cliente', type: 'strong' },
    { key: 'competence', header: 'Competência', type: 'competence', hideBelow: 'lg' },
    { key: 'dueDate', header: 'Vencimento', type: 'date', sortable: true, tone: () => 'negative' },
    { key: 'amount', header: 'Valor', type: 'money', sortable: true, hideBelow: 'lg' },
    { key: 'outstanding', header: 'Em aberto', type: 'money', tone: () => 'negative' },
    { key: 'status', header: 'Status', type: 'status' },
  ];

  protected readonly installmentColumns: Column<Invoice>[] = [
    { key: 'number', header: 'Número', type: 'mono', sortable: true, sub: (r) => (r.installmentNumber ? `Parcela ${r.installmentNumber}` : '') },
    { key: 'customerName', header: 'Cliente', type: 'strong' },
    { key: 'issueDate', header: 'Emissão', type: 'date', sortable: true, hideBelow: 'lg' },
    { key: 'dueDate', header: 'Vencimento', type: 'date', sortable: true },
    { key: 'amount', header: 'Valor', type: 'money', sortable: true },
    { key: 'outstanding', header: 'Em aberto', type: 'money' },
    { key: 'status', header: 'Status', type: 'status', statusDomain: 'installment', sortable: true },
  ];

  protected readonly agingChart = computed(() => {
    if (!this.aging.hasValue()) return null;
    const a = this.aging.value();
    if (!a) return null;
    const p = this.theme.chart();
    const colors: Record<AgingCode, string> = {
      NOT_DUE: p.categorical[0],
      DAYS_0_30: p.categorical[2] ?? p.categorical[1],
      DAYS_31_60: p.negative,
      DAYS_61_90: p.negative,
      DAYS_90_PLUS: p.negative,
    };
    return {
      tooltip: { formatter: axisTooltip({}, valueMoney) },
      legend: { show: false },
      grid: { top: 16 },
      xAxis: { data: a.buckets.map((b) => BUCKET_LABEL[b.code] ?? b.bucket), axisLabel: { interval: 0 } },
      yAxis: { type: 'value', axisLabel: { formatter: axisMoney } },
      series: [
        {
          name: 'Em aberto',
          type: 'bar',
          barMaxWidth: 40,
          data: a.buckets.map((b) => ({ value: toChartNumber(b.outstanding), itemStyle: { color: colors[b.code] ?? p.categorical[0], opacity: b.code === 'DAYS_31_60' ? 0.7 : b.code === 'DAYS_61_90' ? 0.85 : 1 } })),
        },
      ],
    };
  });

  // --- Installment plan drawer -------------------------------------------------
  protected readonly planOpen = signal(false);
  protected readonly planCustomerId = signal<string | null>(null);
  protected readonly planCustomer = signal<string | null>(null);
  protected readonly selected = signal<Set<string>>(new Set());
  protected readonly planError = signal<string | null>(null);
  protected installmentsCount = 6;
  protected firstDueDate = isoDate(new Date(Date.now() + 15 * 86_400_000));
  protected includeLateFees = true;

  protected readonly customerOverdue = rxResource<Page<Invoice>, string | undefined>({
    params: () => (this.planOpen() ? (this.planCustomerId() ?? undefined) : undefined),
    stream: ({ params }) => this.api.invoices({ status: 'OVERDUE', customerId: params, size: 100, sort: 'dueDate,asc' }),
  });

  /** Sum for display only: decimal strings are added in integer cents to avoid float drift. */
  protected readonly selectedTotal = computed(() => {
    const sel = this.selected();
    const items = this.customerOverdue.hasValue() ? (this.customerOverdue.value()?.items ?? []) : [];
    let cents = 0n;
    for (const i of items) {
      if (!sel.has(i.id)) continue;
      const [int, frac = ''] = i.outstanding.replace('-', '').split('.');
      const v = BigInt(int) * 100n + BigInt((frac + '00').slice(0, 2));
      cents += i.outstanding.startsWith('-') ? -v : v;
    }
    const neg = cents < 0n;
    const abs = neg ? -cents : cents;
    return formatMoney(`${neg ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`);
  });

  rowClick(i: Invoice): void {
    if (!this.canWrite()) {
      this.open(i);
      return;
    }
    this.planCustomerId.set(i.customerId);
    this.planCustomer.set(i.customerName);
    this.selected.set(new Set([i.id]));
    this.planError.set(null);
    this.planOpen.set(true);
  }

  open(i: Invoice): void {
    this.router.navigate(['/financeiro/faturas', i.id]);
  }

  toggle(id: string): void {
    this.selected.update((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  createPlan(): void {
    const n = Math.trunc(Number(this.installmentsCount));
    if (!Number.isFinite(n) || n < 1 || n > 36) {
      this.planError.set('Informe de 1 a 36 parcelas.');
      return;
    }
    if (!this.firstDueDate || this.firstDueDate < this.today) {
      this.planError.set('O primeiro vencimento deve ser hoje ou uma data futura.');
      return;
    }
    this.planError.set(null);
    const ids = [...this.selected()];
    this.confirm
      .ask({
        title: 'Confirmar parcelamento',
        message: `Renegociar ${ids.length} fatura(s) de ${this.planCustomer() ?? 'cliente'} (principal ${this.selectedTotal()}) em ${n} parcela(s), primeiro vencimento em ${this.firstDueDate.split('-').reverse().join('/')}${this.includeLateFees ? ', com encargos de atraso' : ''}? As faturas originais serão marcadas como renegociadas.`,
        confirmLabel: 'Criar parcelamento',
      })
      .pipe(
        filter(Boolean),
        switchMap(() => {
          this.busy.set(true);
          return this.api.createInstallmentPlan({ invoiceIds: ids, installments: n, firstDueDate: this.firstDueDate, includeLateFees: this.includeLateFees });
        }),
      )
      .subscribe({
        next: (plan) => {
          this.busy.set(false);
          this.planOpen.set(false);
          this.toast.success(`Parcelamento criado: ${plan.installments.length} parcelas, total ${formatMoney(plan.total)}.`);
          this.overdue.reload();
          this.installments.reload();
          this.aging.reload();
        },
        error: (e) => {
          this.busy.set(false);
          this.toast.error(e, 'Parcelamento não criado');
        },
      });
  }

  scan(): void {
    this.confirm
      .ask({ title: 'Atualizar vencidos', message: 'Marcar como vencidas as faturas em aberto com vencimento anterior a hoje? A rotina também roda automaticamente.', confirmLabel: 'Executar' })
      .pipe(
        filter(Boolean),
        switchMap(() => {
          this.busy.set(true);
          return this.api.overdueScan();
        }),
      )
      .subscribe({
        next: (r) => {
          this.busy.set(false);
          this.toast.success(r.markedOverdue ? `${r.markedOverdue} fatura(s) marcadas como vencidas.` : 'Nenhuma fatura nova vencida.');
          this.aging.reload();
          this.overdue.reload();
        },
        error: (e) => {
          this.busy.set(false);
          this.toast.error(e, 'Varredura não executada');
        },
      });
  }
}
