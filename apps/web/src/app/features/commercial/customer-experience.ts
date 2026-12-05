import { ChangeDetectionStrategy, Component, WritableSignal, computed, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { MatSelectModule } from '@angular/material/select';
import { filter, switchMap } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { ChurnRiskRow, CommercialApi, HealthScoreRow, Renewal, Survey, Ticket, TicketStatus } from '../../core/api/commercial.api';
import { Page } from '../../core/api/api-client';
import { axisNumber, axisTooltip, valueInteger } from '../../core/format/chart-format';
import { formatCompetence, formatDate, formatDecimal } from '../../core/format/format';
import { ThemeService } from '../../core/theme/theme.service';
import { Column, TableQuery, tableQuery } from '../../shared/ui/data-table';
import { Confirm, Toast } from '../../shared/ui/feedback';
import { defaultCompetenceRange } from '../../shared/ui/page-header';
import { statusLabel } from '../../shared/ui/status-badge';
import { SHARED } from '../../shared/shared';
import { HEALTH_COMPONENT_LABEL, RISK_FACTOR_LABEL, STAGE_LABEL, TICKET_CATEGORY_LABEL, label } from './labels';
import { competencePeriod } from './period';

type Tab = 'saude' | 'churn' | 'tickets' | 'satisfacao' | 'renovacoes';

const TABS: { value: Tab; label: string }[] = [
  { value: 'saude', label: 'Health score' },
  { value: 'churn', label: 'Risco de churn' },
  { value: 'tickets', label: 'Tickets e SLA' },
  { value: 'satisfacao', label: 'NPS e CSAT' },
  { value: 'renovacoes', label: 'Renovações' },
];

@Component({
  selector: 'ef-customer-experience',
  imports: [...SHARED, FormsModule, MatSelectModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './customer-experience.html',
  styleUrl: './customer-experience.scss',
})
export class CustomerExperiencePage {
  readonly aba = input<string | undefined>(undefined);

  private readonly api = inject(CommercialApi);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly theme = inject(ThemeService);
  private readonly confirm = inject(Confirm);
  private readonly toast = inject(Toast);

  protected readonly tabs = TABS;
  protected readonly tab = computed<Tab>(() => TABS.find((t) => t.value === this.aba())?.value ?? 'saude');
  protected readonly canWriteCx = computed(() => this.auth.can('cxWrite'));
  protected readonly canRenew = computed(() => this.auth.can('renewalWrite'));
  protected readonly busy = signal<string | null>(null);

  protected readonly never = () => false;
  protected readonly int = (v: number) => formatDecimal(v, 0);
  protected readonly lbl = label;
  protected readonly stageLabel = STAGE_LABEL;
  protected readonly categoryLabel = TICKET_CATEGORY_LABEL;

  // Summary strip
  protected readonly sla = rxResource({ stream: () => this.api.slaSummary() });

  // Health
  protected readonly band = signal('');
  protected readonly healthQuery = signal(tableQuery(20, 'score,asc'));
  protected readonly health = rxResource({
    params: () => ({ ...this.healthQuery(), band: this.band() }),
    stream: ({ params }) => this.api.healthScores(params),
  });
  protected readonly healthColumns: Column<HealthScoreRow>[] = [
    { key: 'legalName', header: 'Cliente', type: 'strong' },
    { key: 'score', header: 'Score', type: 'integer', sortable: true, tone: (r) => (r.band === 'AT_RISK' ? 'negative' : r.band === 'ATTENTION' ? 'warning' : 'positive') },
    ...(['payment', 'satisfaction', 'support', 'engagement', 'consumption'] as const).map(
      (name): Column<HealthScoreRow> => ({
        key: `c_${name}`,
        header: HEALTH_COMPONENT_LABEL[name].split(' ')[0],
        type: 'integer',
        hideBelow: name === 'payment' || name === 'satisfaction' ? 'md' : 'lg',
        value: (r) => r.components.find((c) => c.name === name)?.score ?? null,
      }),
    ),
    { key: 'band', header: 'Faixa', type: 'status' },
  ];

  // Churn
  protected readonly level = signal('');
  protected readonly churnQuery = signal(tableQuery(20, null));
  protected readonly churn = rxResource({
    params: () => ({ ...this.churnQuery(), level: this.level() }),
    stream: ({ params }) => this.api.churnRisk(params),
  });
  protected readonly churnColumns: Column<ChurnRiskRow>[] = [
    { key: 'legalName', header: 'Cliente', type: 'strong', sub: (r) => r.factors.map((f) => label(RISK_FACTOR_LABEL, f.code)).join(' · ') || 'Sem fatores de risco' },
    { key: 'riskScore', header: 'Risco', type: 'integer', tone: (r) => (r.level === 'HIGH' ? 'negative' : r.level === 'MEDIUM' ? 'warning' : null) },
    { key: 'healthScore', header: 'Health', type: 'integer', hideBelow: 'md' },
    { key: 'factors', header: 'Fatores', type: 'integer', value: (r) => r.factors.length, hideBelow: 'lg' },
    { key: 'level', header: 'Nível', type: 'status', statusDomain: 'risk' },
  ];

  // Tickets
  protected readonly ticketStatus = signal('');
  protected readonly ticketPriority = signal('');
  protected readonly ticketSla = signal('');
  protected readonly ticketQuery = signal(tableQuery(20, 'openedAt,desc'));
  protected readonly tickets = rxResource<Page<Ticket>, object>({
    params: () => ({ ...this.ticketQuery(), status: this.ticketStatus(), priority: this.ticketPriority(), sla: this.ticketSla() }),
    stream: ({ params }) => this.api.tickets(params),
  });
  protected readonly ticketColumns: Column<Ticket>[] = [
    { key: 'subject', header: 'Assunto', type: 'strong', sub: (r) => label(TICKET_CATEGORY_LABEL, r.category) },
    { key: 'priority', header: 'Prioridade', type: 'status', statusDomain: 'priority', sortable: true },
    { key: 'openedAt', header: 'Aberto em', type: 'datetime', sortable: true, hideBelow: 'md' },
    { key: 'slaDueAt', header: 'Prazo SLA', type: 'datetime', sub: (r) => `${r.slaHours}h`, hideBelow: 'lg' },
    { key: 'slaStatus', header: 'SLA', type: 'status', statusDomain: 'sla' },
    { key: 'status', header: 'Status', type: 'status', statusDomain: 'ticket', sortable: true },
  ];
  protected readonly ticketStatuses: TicketStatus[] = ['OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER', 'RESOLVED', 'CLOSED'];
  protected readonly ticketStatusLabel = (s: string) => statusLabel(s, 'ticket');
  protected readonly selectedTicket = signal<Ticket | null>(null);
  protected readonly ticketNewStatus = signal<TicketStatus | ''>('');

  // Satisfaction
  protected readonly range = signal(defaultCompetenceRange(12, 0));
  protected readonly satisfaction = rxResource({
    params: () => competencePeriod(this.range()),
    stream: ({ params }) => this.api.satisfaction(params),
  });
  protected readonly surveyQuery = signal(tableQuery(10, 'answeredAt,desc'));
  protected readonly surveys = rxResource({ params: () => this.surveyQuery(), stream: ({ params }) => this.api.surveys(params) });
  protected readonly surveyColumns: Column<Survey>[] = [
    { key: 'type', header: 'Pesquisa', type: 'strong', sub: (r) => r.comment },
    { key: 'score', header: 'Nota', type: 'integer', sortable: true, tone: (r) => (r.type === 'NPS' ? (r.score >= 9 ? 'positive' : r.score <= 6 ? 'negative' : null) : r.score >= 8 ? 'positive' : null) },
    { key: 'answeredAt', header: 'Respondida em', type: 'datetime', sortable: true },
  ];
  protected readonly reloadSatisfaction = () => this.satisfaction.reload();
  protected readonly npsChart = computed(() => {
    if (!this.satisfaction.hasValue()) return null;
    const rows = this.satisfaction.value()?.monthly ?? [];
    const p = this.theme.chart();
    return {
      tooltip: { formatter: axisTooltip({}, valueInteger) },
      legend: { data: ['NPS', 'Respostas NPS', 'CSAT médio (0–10)'] },
      xAxis: { data: rows.map((r) => formatCompetence(r.competence)) },
      yAxis: [
        { type: 'value', min: -100, max: 100, axisLabel: { formatter: axisNumber } },
        { type: 'value', splitLine: { show: false }, axisLabel: { formatter: axisNumber } },
      ],
      series: [
        { name: 'Respostas NPS', type: 'bar', yAxisIndex: 1, barMaxWidth: 16, itemStyle: { color: p.categorical[3], opacity: 0.45 }, data: rows.map((r) => r.nps.responses) },
        { name: 'NPS', type: 'line', symbolSize: 6, lineStyle: { width: 2, color: p.categorical[0] }, itemStyle: { color: p.categorical[0] }, data: rows.map((r) => r.nps.score) },
        { name: 'CSAT médio (0–10)', type: 'line', yAxisIndex: 1, symbolSize: 6, lineStyle: { width: 2, type: 'dashed', color: p.positive }, itemStyle: { color: p.positive }, data: rows.map((r) => r.csat.averageScore) },
      ],
    };
  });

  // Renewals
  protected readonly withinDays = signal(120);
  protected readonly renewals = rxResource({ params: () => this.withinDays(), stream: ({ params }) => this.api.renewals(params) });
  protected readonly renewalColumns: Column<Renewal>[] = [
    { key: 'legalName', header: 'Cliente', type: 'strong', sub: (r) => r.code },
    { key: 'endDate', header: 'Fim do contrato', type: 'date', sub: (r) => `em ${r.daysToExpire} dias` },
    { key: 'monthlyVolumeMwh', header: 'Volume mensal', type: 'energy', hideBelow: 'md' },
    { key: 'monthlyRevenueBrl', header: 'Receita mensal', type: 'money' },
    {
      key: 'renewalStage',
      header: 'Renovação',
      value: (r) => (r.renewalStage ? label(STAGE_LABEL, r.renewalStage) : 'Sem oportunidade'),
      tone: (r) => (r.renewalOpportunityId ? 'positive' : r.daysToExpire <= 60 ? 'negative' : 'warning'),
    },
  ];

  protected readonly priorities = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
  protected readonly selectedRenewal = signal<Renewal | null>(null);

  openRenewal(r: Renewal): void {
    this.selectedRenewal.set(r);
  }

  setTab(t: Tab): void {
    this.router.navigate([], { queryParams: { aba: t === 'saude' ? null : t }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  resetPage(q: WritableSignal<TableQuery>): void {
    q.update((v) => ({ ...v, page: 0 }));
  }

  openCustomer(id: string | null): void {
    if (id) this.router.navigate(['/comercial/crm/clientes', id]);
  }

  openTicket(t: Ticket): void {
    this.selectedTicket.set(t);
    this.ticketNewStatus.set(t.status);
  }

  saveTicket(): void {
    const t = this.selectedTicket();
    const status = this.ticketNewStatus();
    if (!t || !status || status === t.status) return;
    this.busy.set(t.id);
    this.api.updateTicket(t.id, { version: t.version, status }).subscribe({
      next: (u) => {
        this.busy.set(null);
        this.selectedTicket.set(u);
        this.tickets.reload();
        this.sla.reload();
        this.toast.success(`Ticket atualizado para "${statusLabel(u.status, 'ticket')}".`);
      },
      error: (e) => {
        this.busy.set(null);
        this.toast.error(e, 'Não foi possível atualizar o ticket');
        this.tickets.reload();
      },
    });
  }

  createRenewal(r: Renewal): void {
    this.confirm
      .ask({
        title: 'Criar oportunidade de renovação',
        message: `Uma oportunidade de renovação do contrato ${r.code} (${r.legalName}) será criada no pipeline, com início em ${formatDate(r.endDate)}.`,
        confirmLabel: 'Criar oportunidade',
      })
      .pipe(
        filter(Boolean),
        switchMap(() => {
          this.busy.set(r.contractId);
          return this.api.createRenewalOpportunity(r.contractId);
        }),
      )
      .subscribe({
        next: () => {
          this.busy.set(null);
          this.selectedRenewal.set(null);
          this.renewals.reload();
          this.toast.success('Oportunidade de renovação criada no pipeline.');
        },
        error: (e) => {
          this.busy.set(null);
          this.toast.error(e, 'Não foi possível criar a renovação');
        },
      });
  }
}
