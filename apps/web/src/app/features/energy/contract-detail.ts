import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { Observable, filter, switchMap } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { ContractAuditEntry, ContractRevision, EnergyApi, EnergyContract } from '../../core/api/energy.api';
import { axisNumber, axisTooltip, valueEnergy } from '../../core/format/chart-format';
import { formatCompetence, formatDate, formatEnergy, formatMoney, toChartNumber } from '../../core/format/format';
import { ThemeService } from '../../core/theme/theme.service';
import { Column } from '../../shared/ui/data-table';
import { Confirm, Toast } from '../../shared/ui/feedback';
import { SHARED } from '../../shared/shared';
import { AUDIT_ACTION_LABEL, CONTRACT_TYPE_LABEL, REVISION_KIND_LABEL, SOURCE_LABEL, SUBMARKET_LABEL } from './labels';
import { statusLabel } from '../../shared/ui/status-badge';

@Component({
  selector: 'ef-contract-detail',
  imports: [...SHARED, RouterLink, ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './contract-detail.html',
  styleUrl: './contract-detail.scss',
})
export class ContractDetail {
  readonly id = input.required<string>();

  private readonly api = inject(EnergyApi);
  private readonly auth = inject(AuthService);
  private readonly confirm = inject(Confirm);
  private readonly toast = inject(Toast);
  private readonly fb = inject(FormBuilder);
  private readonly router = inject(Router);
  private readonly theme = inject(ThemeService);

  protected readonly contract = rxResource({ params: () => this.id(), stream: ({ params }) => this.api.contract(params) });
  protected readonly revisions = rxResource({ params: () => this.id(), stream: ({ params }) => this.api.revisions(params) });
  protected readonly audit = rxResource({ params: () => this.id(), stream: ({ params }) => this.api.audit(params) });
  protected readonly consumption = rxResource({ params: () => this.id(), stream: ({ params }) => this.api.consumption(params) });
  /** Profitability is only defined for SALE contracts (the API answers 422 otherwise). */
  protected readonly profitability = rxResource({
    params: () => {
      const c = this.c();
      return c && c.type === 'SALE' ? c.id : undefined;
    },
    stream: ({ params }) => this.api.profitability(params),
  });
  protected readonly adjustment = rxResource({
    params: () => {
      const c = this.c();
      return c && c.status === 'ACTIVE' ? c.id : undefined;
    },
    stream: ({ params }) => this.api.priceAdjustmentPreview(params),
  });

  protected readonly c = computed<EnergyContract | null>(() => (this.contract.hasValue() ? (this.contract.value() ?? null) : null));
  protected readonly auditItems = computed<ContractAuditEntry[]>(() =>
    this.audit.hasValue() ? [...(this.audit.value() ?? [])].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)) : [],
  );
  protected readonly reloadConsumption = () => this.consumption.reload();
  protected readonly never = () => false;

  protected readonly busy = signal(false);
  protected readonly renewOpen = signal(false);
  protected readonly reasonOpen = signal<'terminate' | 'reject' | null>(null);

  protected readonly typeLabel = CONTRACT_TYPE_LABEL;
  protected readonly submarketLabel = SUBMARKET_LABEL;
  protected readonly sourceLabel = SOURCE_LABEL;
  protected readonly actionLabel = (a: string) => AUDIT_ACTION_LABEL[a] ?? a;
  protected readonly status = (s: string | null) => statusLabel(s, 'contract');

  private readonly canWrite = computed(() => this.auth.can('energyWrite'));
  private readonly canApprove = computed(() => this.auth.can('energyApprove'));
  protected readonly actions = computed(() => {
    const c = this.c();
    if (!c) return { submit: false, approve: false, reject: false, renew: false, terminate: false, adjust: false };
    return {
      submit: c.status === 'DRAFT' && this.canWrite(),
      approve: c.status === 'PENDING_APPROVAL' && this.canApprove(),
      reject: c.status === 'PENDING_APPROVAL' && this.canApprove(),
      renew: ['ACTIVE', 'EXPIRED'].includes(c.status) && this.canWrite(),
      terminate: ['APPROVED', 'ACTIVE'].includes(c.status) && this.canWrite(),
      adjust: c.status === 'ACTIVE' && this.canWrite(),
    };
  });

  protected readonly revisionColumns: Column<ContractRevision>[] = [
    { key: 'revisionNo', header: 'Rev.', type: 'integer', width: '56px' },
    { key: 'kind', header: 'Tipo', type: 'strong', value: (r) => REVISION_KIND_LABEL[r.kind] ?? r.kind, sub: (r) => r.reason },
    { key: 'monthlyVolumeMwh', header: 'Volume mensal', type: 'energy' },
    { key: 'priceBrlMwh', header: 'Preço (R$/MWh)', type: 'money' },
    { key: 'flexibilityPct', header: 'Flex.', type: 'percent' },
    { key: 'effectiveFrom', header: 'Vigência', type: 'date', value: (r) => r.effectiveFrom ?? r.startDate, sub: (r) => `até ${formatDate(r.endDate)}` },
    { key: 'createdAt', header: 'Registrado em', type: 'datetime', sub: (r) => r.createdBy },
  ];

  protected readonly renewForm = this.fb.nonNullable.group({
    termMonths: [12, [Validators.required, Validators.min(1), Validators.max(240)]],
    priceBrlMwh: ['', [Validators.pattern(/^\d{1,10}([.,]\d{1,2})?$/)]],
    monthlyVolumeMwh: ['', [Validators.pattern(/^\d{1,11}([.,]\d{1,3})?$/)]],
  });

  protected readonly reasonForm = this.fb.nonNullable.group({
    reason: ['', [Validators.required, Validators.minLength(10), Validators.maxLength(500)]],
  });

  protected readonly fmtMoney = formatMoney;
  protected readonly fmtEnergy = formatEnergy;

  protected readonly consumptionChart = computed(() => {
    if (!this.consumption.hasValue()) return null;
    const rows = this.consumption.value() ?? [];
    const p = this.theme.chart();
    return {
      tooltip: { formatter: axisTooltip({}, valueEnergy) },
      legend: { data: ['Consumido', 'Contratado', 'Limite superior', 'Limite inferior'] },
      xAxis: { data: rows.map((r) => formatCompetence(r.competence)) },
      yAxis: { type: 'value', axisLabel: { formatter: axisNumber } },
      series: [
        {
          name: 'Consumido',
          type: 'bar',
          barMaxWidth: 14,
          data: rows.map((r) => ({
            value: toChartNumber(r.consumedMwh),
            itemStyle: { color: r.anomaly ? p.negative : p.consumed },
          })),
        },
        { name: 'Contratado', type: 'line', symbol: 'none', step: 'middle', lineStyle: { width: 2, color: p.categorical[0] }, itemStyle: { color: p.categorical[0] }, data: rows.map((r) => toChartNumber(r.contractedMwh)) },
        { name: 'Limite superior', type: 'line', symbol: 'none', step: 'middle', lineStyle: { width: 1, type: 'dashed', color: p.projected }, itemStyle: { color: p.projected }, data: rows.map((r) => toChartNumber(r.maxMwh)) },
        { name: 'Limite inferior', type: 'line', symbol: 'none', step: 'middle', lineStyle: { width: 1, type: 'dotted', color: p.projected }, itemStyle: { color: p.projected }, data: rows.map((r) => toChartNumber(r.minMwh)) },
      ],
    };
  });

  protected readonly anomalies = computed(() => (this.consumption.hasValue() ? (this.consumption.value() ?? []).filter((r) => r.anomaly).length : 0));

  submit(c: EnergyContract): void {
    this.run(
      { title: 'Enviar para aprovação', message: `O contrato ${c.code} seguirá para aprovação (quatro olhos: outro usuário precisa aprovar).`, confirmLabel: 'Enviar' },
      () => this.api.submit(c.id),
      'Contrato enviado para aprovação.',
    );
  }

  approve(c: EnergyContract): void {
    this.run(
      {
        title: 'Aprovar contrato',
        message: `Aprovar ${c.code} com ${c.counterpartyName} (valor total ${formatMoney(c.totalValueBrl)})? Se o fornecimento já começou, o contrato é ativado imediatamente.`,
        confirmLabel: 'Aprovar',
      },
      () => this.api.approve(c.id),
      'Contrato aprovado.',
    );
  }

  applyAdjustment(c: EnergyContract): void {
    const a = this.adjustment.hasValue() ? this.adjustment.value() : undefined;
    this.run(
      {
        title: 'Aplicar reajuste anual',
        message: `O preço passa de ${formatMoney(a?.currentPriceBrlMwh)} para ${formatMoney(a?.adjustedPriceBrlMwh)}/MWh (índice simulado). Um aditivo de preço será registrado.`,
        confirmLabel: 'Aplicar reajuste',
      },
      () => this.api.applyPriceAdjustment(c.id),
      'Reajuste aplicado.',
    );
  }

  submitReason(c: EnergyContract): void {
    if (this.reasonForm.invalid) {
      this.reasonForm.markAllAsTouched();
      return;
    }
    const reason = this.reasonForm.getRawValue().reason.trim();
    const mode = this.reasonOpen();
    if (mode === 'reject') {
      this.busy.set(true);
      this.api.reject(c.id, reason).subscribe({
        next: (u) => this.done(u, 'Contrato devolvido para revisão.'),
        error: (e) => this.fail(e, 'Não foi possível devolver'),
      });
      return;
    }
    this.run(
      {
        title: 'Rescindir contrato',
        message: `A rescisão de ${c.code} com ${c.counterpartyName} é irreversível e encerra o faturamento das competências seguintes.`,
        confirmLabel: 'Rescindir',
        tone: 'danger',
      },
      () => this.api.terminate(c.id, reason),
      'Contrato rescindido.',
    );
  }

  submitRenew(c: EnergyContract): void {
    if (this.renewForm.invalid) {
      this.renewForm.markAllAsTouched();
      return;
    }
    const v = this.renewForm.getRawValue();
    this.busy.set(true);
    this.api
      .renew(c.id, {
        termMonths: v.termMonths,
        priceBrlMwh: v.priceBrlMwh ? v.priceBrlMwh.replace(',', '.') : undefined,
        monthlyVolumeMwh: v.monthlyVolumeMwh ? v.monthlyVolumeMwh.replace(',', '.') : undefined,
      })
      .subscribe({
        next: (renewal) => {
          this.busy.set(false);
          this.renewOpen.set(false);
          this.toast.success(`Renovação ${renewal.code} criada como rascunho.`);
          this.router.navigate(['/energia/contratos', renewal.id]);
        },
        error: (e) => this.fail(e, 'Não foi possível renovar'),
      });
  }

  openReason(mode: 'terminate' | 'reject'): void {
    this.reasonForm.reset();
    this.reasonOpen.set(mode);
  }

  private run(opts: Parameters<Confirm['ask']>[0], action: () => Observable<EnergyContract>, ok: string): void {
    this.confirm
      .ask(opts)
      .pipe(
        filter(Boolean),
        switchMap(() => {
          this.busy.set(true);
          return action();
        }),
      )
      .subscribe({ next: (u) => this.done(u, ok), error: (e) => this.fail(e, 'Operação não concluída') });
  }

  private done(updated: EnergyContract, msg: string): void {
    this.busy.set(false);
    this.reasonOpen.set(null);
    this.contract.set(updated);
    this.revisions.reload();
    this.audit.reload();
    this.toast.success(msg);
  }

  private fail(e: unknown, prefix: string): void {
    this.busy.set(false);
    this.toast.error(e, prefix);
  }
}
