import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { of } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { Role } from '../../core/auth/roles';
import { IntelligenceApi, SuggestedAction, UsageAggregate } from '../../core/api/intelligence.api';
import { formatDateTime, formatDecimal, formatPercent } from '../../core/format/format';
import { Column, tableQuery } from '../../shared/ui/data-table';
import { Confirm, Toast } from '../../shared/ui/feedback';
import { SHARED } from '../../shared/shared';
import { AnswerView } from './answer-view';
import { ACTION_TYPE_LABEL, INTENT_LABEL, OUTCOME_LABEL } from './answer-format';

interface UsageRow extends UsageAggregate {
  key: string;
  label: string;
}

interface EvalResult {
  id: string;
  question?: string;
  intent?: string;
  outcome?: string;
  passed?: boolean;
  category?: string;
  latencyMs?: number;
  failures?: string[];
}

@Component({
  selector: 'ef-ai-reports',
  imports: [...SHARED, FormsModule, AnswerView],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ef-page-header title="Relatórios de IA" eyebrow="Inteligência" subtitle="Resumo executivo diário, ações sugeridas aguardando decisão humana, consumo do modelo e avaliação de qualidade" />

    <div class="ef-stack">
      @if (canSummary()) {
        <section class="ef-panel">
          <header class="ef-panel__header">
            <div>
              <h2 class="ef-panel__title">Resumo executivo do dia</h2>
              <p class="ef-panel__subtitle">Gerado sob demanda a partir dos serviços de energia, financeiro e comercial</p>
            </div>
            <button type="button" class="ef-btn ef-btn--ghost ef-btn--sm" (click)="summary.reload()" [disabled]="summary.isLoading()"><ef-icon name="refresh" [size]="14" /> Atualizar</button>
          </header>
          <div class="ef-panel__body">
            @if (summary.error()) {
              <ef-error-state [error]="summary.error()" [compact]="true" (retry)="summary.reload()" />
            } @else if (summary.isLoading() && !summary.hasValue()) {
              <ef-skeleton kind="block" [height]="320" />
            } @else if (summary.value(); as s) {
              <ef-answer-view [answer]="s" />
            }
          </div>
        </section>
      }

      <section class="ef-panel">
        <header class="ef-panel__header">
          <div>
            <h2 class="ef-panel__title">Ações sugeridas</h2>
            <p class="ef-panel__subtitle">Propostas do assistente. A decisão é apenas registrada (nada é executado) e precisa ser tomada por outro usuário com perfil aprovador.</p>
          </div>
          <div class="ef-panel__toolbar">
            <label class="ef-field inline">
              <span class="ef-field__label">Status</span>
              <select class="ef-select-native" [ngModel]="status()" (ngModelChange)="setStatus($event)">
                <option value="PENDING">Pendentes</option>
                <option value="APPROVED">Aprovadas</option>
                <option value="REJECTED">Rejeitadas</option>
                <option value="">Todas</option>
              </select>
            </label>
          </div>
        </header>
        <ef-data-table
          [ref]="actions"
          [columns]="actionColumns"
          [(query)]="actionQuery"
          [clickable]="true"
          (rowClick)="selected.set($event)"
          caption="Ações sugeridas"
          trackBy="id"
          emptyTitle="Nenhuma ação neste status"
          [emptyMessage]="null"
        />
      </section>

      @if (canUsage()) {
        <div class="ef-grid-2">
          <section class="ef-panel">
            <header class="ef-panel__header">
              <div>
                <h2 class="ef-panel__title">Consumo do modelo</h2>
                <p class="ef-panel__subtitle">{{ usagePeriod() }}</p>
              </div>
            </header>
            <div class="ef-panel__body">
              <ef-async [ref]="usage" skeleton="kpis" [rows]="4" [isEmpty]="never">
                <ng-template [efReady]="usage" let-u>
                  <div class="ef-kpi-row">
                    <ef-kpi label="Perguntas" [value]="int(u.totals.requests)" [hint]="'Latência média ' + int(u.totals.avgLatencyMs) + ' ms'" />
                    <ef-kpi label="Tokens" [value]="int(u.totals.promptTokens + u.totals.completionTokens)" [hint]="int(u.totals.promptTokens) + ' entrada · ' + int(u.totals.completionTokens) + ' saída'" />
                    <ef-kpi label="Custo estimado" [value]="'US$ ' + usd(u.totals.costUsd)" />
                    <ef-kpi
                      label="Orçamento de hoje"
                      [value]="int(u.budgetToday.tokensUsed) + ' / ' + int(u.budgetToday.tokensLimit)"
                      [hint]="'Custo US$ ' + usd(u.budgetToday.costUsdUsed) + ' de ' + usd(u.budgetToday.costUsdLimit) + (u.budgetToday.exhausted ? ' · esgotado' : '')"
                      [tone]="u.budgetToday.exhausted ? 'negative' : 'neutral'"
                    />
                  </div>
                </ng-template>
              </ef-async>
            </div>
            <ef-data-table [rows]="usageRows()" [columns]="usageColumns" [paginated]="false" caption="Consumo por intenção" trackBy="key" emptyTitle="Sem uso no período" [emptyMessage]="null" />
          </section>

          <section class="ef-panel">
            <header class="ef-panel__header">
              <div>
                <h2 class="ef-panel__title">Última avaliação de qualidade</h2>
                <p class="ef-panel__subtitle">Conjunto de perguntas de referência executado contra os serviços</p>
              </div>
            </header>
            <div class="ef-panel__body">
              <ef-async [ref]="evaluation" skeleton="kpis" [rows]="3" [isEmpty]="never" emptyTitle="Nenhuma avaliação executada">
                <ng-template [efReady]="evaluation" let-e>
                  <div class="ef-kpi-row">
                    <ef-kpi label="Aprovação" [value]="e.passRate ? ratio(e.passRate) : '—'" [hint]="int(e.passed ?? 0) + ' de ' + int(e.total ?? 0) + ' casos'" [tone]="e.passed === e.total ? 'positive' : 'warning'" />
                    <ef-kpi label="Execução" [value]="dt(e.finishedAt ?? e.startedAt)" [hint]="'Modo ' + (e.mode ?? '—') + ' · provedor ' + (e.provider ?? '—')" />
                  </div>
                </ng-template>
              </ef-async>
            </div>
            <ef-data-table [rows]="evalRows()" [columns]="evalColumns" [paginated]="false" maxHeight="360px" caption="Casos da avaliação" trackBy="id" emptyTitle="Sem casos" [emptyMessage]="null" />
          </section>
        </div>
      }
    </div>

    <ef-drawer [open]="!!selected()" (openChange)="!$event && selected.set(null)" title="Ação sugerida" [eyebrow]="selected() ? actionLabel(selected()!.type) : ''" width="520px">
      @if (selected(); as a) {
        <dl class="ef-dl ef-dl--cols">
          <div><dt>Status</dt><dd><ef-status-badge [status]="a.status" /></dd></div>
          <div><dt>Criada em</dt><dd>{{ dt(a.createdAt) }}</dd></div>
          <div><dt>Alvo</dt><dd>{{ a.targetKind ?? '—' }}</dd></div>
          <div><dt>Perfis aprovadores</dt><dd>{{ a.approverRoles.join(', ') }}</dd></div>
          @if (a.decidedAt) {
            <div><dt>Decidida em</dt><dd>{{ dt(a.decidedAt) }}</dd></div>
            <div><dt>Observação</dt><dd>{{ a.decisionNote || '—' }}</dd></div>
          }
        </dl>
        <p class="desc">{{ a.description }}</p>
        <p class="ef-note">{{ a.executionNote }}</p>
        @if (a.status === 'PENDING' && !canDecide(a)) {
          <p class="ef-note">{{ decideHint(a) }}</p>
        }
      }
      @if (selected(); as a) {
        @if (a.status === 'PENDING' && canDecide(a)) {
          <ng-container drawer-actions>
            <button type="button" class="ef-btn ef-btn--danger" (click)="decide(a, 'reject')" [disabled]="busy()">Rejeitar</button>
            <button type="button" class="ef-btn ef-btn--primary" (click)="decide(a, 'approve')" [disabled]="busy()">Aprovar</button>
          </ng-container>
        }
      }
    </ef-drawer>
  `,
  styles: `
    .inline select { width: auto; min-width: 140px; }
    .inline { display: flex; flex-direction: row; white-space: nowrap; align-items: center; gap: var(--ef-space-2); }
    .desc { margin: var(--ef-space-4) 0 var(--ef-space-2); color: var(--ef-color-text-primary); line-height: 1.5; }
  `,
})
export class AiReportsPage {
  private readonly api = inject(IntelligenceApi);
  private readonly auth = inject(AuthService);
  private readonly confirm = inject(Confirm);
  private readonly toast = inject(Toast);

  protected readonly canSummary = computed(() => this.auth.can('aiSummary'));
  protected readonly canUsage = computed(() => this.auth.can('aiUsage'));

  protected readonly summary = rxResource({
    params: () => this.canSummary(),
    stream: ({ params }) => (params ? this.api.dailySummary() : of(null)),
  });

  protected readonly status = signal('PENDING');
  protected readonly actionQuery = signal(tableQuery(10));
  protected readonly actions = rxResource({
    params: () => ({ status: this.status() || undefined, page: this.actionQuery().page, size: this.actionQuery().size }),
    stream: ({ params }) => this.api.suggestedActions(params),
  });
  protected readonly selected = signal<SuggestedAction | null>(null);
  protected readonly busy = signal(false);

  protected readonly usage = rxResource({ params: () => this.canUsage(), stream: ({ params }) => (params ? this.api.usage() : of(undefined)) });
  protected readonly evaluation = rxResource({ params: () => this.canUsage(), stream: ({ params }) => (params ? this.api.latestEvaluation() : of(undefined)) });

  protected readonly usagePeriod = computed(() => {
    const u = this.usage.hasValue() ? this.usage.value() : null;
    return u ? `Últimos 30 dias (${u.from.split('-').reverse().join('/')} a ${u.to.split('-').reverse().join('/')})` : 'Últimos 30 dias';
  });

  protected readonly usageRows = computed<UsageRow[] | null>(() => {
    if (this.usage.error()) return [];
    const u = this.usage.hasValue() ? this.usage.value() : null;
    if (!u) return null;
    return Object.entries(u.byIntent)
      .map(([key, v]) => ({ key, label: INTENT_LABEL[key] ?? key, ...v }))
      .sort((a, b) => b.requests - a.requests);
  });

  protected readonly evalRows = computed<EvalResult[] | null>(() => {
    if (this.evaluation.error()) return [];
    const e = this.evaluation.hasValue() ? this.evaluation.value() : null;
    if (!e) return null;
    const report = e['report'] as { results?: EvalResult[] } | undefined;
    return report?.results ?? [];
  });

  protected readonly actionColumns: Column<SuggestedAction>[] = [
    { key: 'type', header: 'Tipo', type: 'strong', value: (r) => this.actionLabel(r.type) },
    { key: 'description', header: 'Descrição' },
    { key: 'status', header: 'Status', type: 'status' },
    { key: 'createdAt', header: 'Criada em', type: 'datetime', hideBelow: 'lg' },
  ];

  protected readonly usageColumns: Column<UsageRow>[] = [
    { key: 'label', header: 'Intenção', type: 'strong' },
    { key: 'requests', header: 'Perguntas', type: 'integer' },
    { key: 'tokens', header: 'Tokens', type: 'integer', value: (r) => r.promptTokens + r.completionTokens },
    { key: 'costUsd', header: 'Custo (US$)', align: 'end', value: (r) => formatDecimal(r.costUsd, 4) },
    { key: 'avgLatencyMs', header: 'Latência média (ms)', type: 'integer' },
  ];

  protected readonly evalColumns: Column<EvalResult>[] = [
    { key: 'question', header: 'Pergunta', type: 'strong', sub: (r) => (r.failures?.length ? r.failures.join('; ') : (INTENT_LABEL[r.intent ?? ''] ?? r.intent ?? null)) },
    { key: 'outcome', header: 'Resultado', value: (r) => OUTCOME_LABEL[r.outcome ?? '']?.label ?? r.outcome ?? '—' },
    { key: 'passed', header: 'Status', type: 'status', value: (r) => (r.passed ? 'SUCCESS' : 'FAILED') },
    { key: 'latencyMs', header: 'Latência (ms)', type: 'integer' },
  ];

  protected readonly never = () => false;

  protected setStatus(s: string): void {
    this.status.set(s);
    this.actionQuery.update((q) => ({ ...q, page: 0 }));
  }

  protected canDecide(a: SuggestedAction): boolean {
    const u = this.auth.user();
    return !!u && u.sub !== a.createdBy && this.auth.hasAnyRole(a.approverRoles as Role[]);
  }

  protected decideHint(a: SuggestedAction): string {
    const u = this.auth.user();
    if (u && u.sub === a.createdBy) return 'Você gerou esta proposta; a decisão precisa ser registrada por outro usuário (quatro olhos).';
    return 'Seu perfil não está entre os aprovadores desta ação.';
  }

  protected decide(a: SuggestedAction, kind: 'approve' | 'reject'): void {
    const approve = kind === 'approve';
    this.confirm
      .ask({
        title: approve ? 'Aprovar ação sugerida' : 'Rejeitar ação sugerida',
        message: approve
          ? 'A aprovação fica registrada na trilha de auditoria. Nenhuma alteração é executada automaticamente.'
          : 'Informe o motivo da rejeição. A decisão fica registrada na trilha de auditoria.',
        confirmLabel: approve ? 'Aprovar' : 'Rejeitar',
        tone: approve ? 'primary' : 'danger',
        reasonLabel: approve ? undefined : 'Motivo',
      })
      .subscribe((r) => {
        if (r === null) return;
        const note = typeof r === 'string' ? r : undefined;
        this.busy.set(true);
        (approve ? this.api.approveAction(a.id, note) : this.api.rejectAction(a.id, note)).subscribe({
          next: (updated) => {
            this.busy.set(false);
            this.selected.set(updated);
            this.toast.success(approve ? 'Aprovação registrada.' : 'Rejeição registrada.');
            this.actions.reload();
          },
          error: (err) => {
            this.busy.set(false);
            this.toast.error(err, approve ? 'Não foi possível aprovar' : 'Não foi possível rejeitar');
          },
        });
      });
  }

  protected actionLabel(t: string): string {
    return ACTION_TYPE_LABEL[t] ?? t;
  }
  protected dt(v: string | null | undefined): string {
    return formatDateTime(v);
  }
  protected int(v: number): string {
    return formatDecimal(v ?? 0, 0);
  }
  protected usd(v: string): string {
    return formatDecimal(v ?? '0', 4);
  }
  protected ratio(v: string): string {
    return formatPercent(v, { scale: 'ratio', decimals: 1 });
  }
}
