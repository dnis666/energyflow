import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { MatSelectModule } from '@angular/material/select';
import { filter, of, switchMap } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { CommercialApi, Customer, Lead, LeadDetail } from '../../core/api/commercial.api';
import { Page } from '../../core/api/api-client';
import { debounced } from '../../core/util/signals';
import { Column, tableQuery } from '../../shared/ui/data-table';
import { Confirm, Toast } from '../../shared/ui/feedback';
import { SHARED } from '../../shared/shared';
import {
  CUSTOMER_STATUS_OPTIONS,
  LEAD_SOURCES,
  LEAD_SOURCE_LABEL,
  LEAD_STATUS_OPTIONS,
  SEGMENTS,
  SEGMENT_LABEL,
  SIZE_LABEL,
  SUBMARKETS,
  SUBMARKET_LABEL,
  label,
} from './labels';

type Tab = 'leads' | 'clientes';

@Component({
  selector: 'ef-crm',
  imports: [...SHARED, FormsModule, MatSelectModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ef-page-header title="CRM" eyebrow="Comercial" subtitle="Leads em prospecção e carteira de clientes do mercado livre" />

    <div class="ef-tabs" role="tablist" aria-label="Seções do CRM">
      <button type="button" role="tab" [attr.aria-selected]="tab() === 'leads'" (click)="setTab('leads')">
        Leads
        @if (leads.hasValue()) {
          <span class="count">{{ leads.value()?.total ?? 0 }}</span>
        }
      </button>
      <button type="button" role="tab" [attr.aria-selected]="tab() === 'clientes'" (click)="setTab('clientes')">
        Clientes
        @if (customers.hasValue()) {
          <span class="count">{{ customers.value()?.total ?? 0 }}</span>
        }
      </button>
    </div>

    @if (tab() === 'leads') {
      <section class="ef-panel" role="tabpanel" aria-label="Leads">
        <div class="ef-panel__toolbar" role="search">
          <label class="ef-search">
            <span class="sr-only">Buscar lead</span>
            <ef-icon name="search" [size]="14" />
            <input class="ef-input" type="search" placeholder="Empresa, CNPJ ou contato" [ngModel]="leadSearch()" (ngModelChange)="leadSearch.set($event); resetLeads()" />
          </label>
          <mat-select class="ef-compact-select w-md" aria-label="Status do lead" [ngModel]="leadStatus()" (ngModelChange)="leadStatus.set($event); resetLeads()">
            @for (s of leadStatuses; track s.value) {
              <mat-option [value]="s.value">{{ s.label }}</mat-option>
            }
          </mat-select>
          <mat-select class="ef-compact-select w-md" aria-label="Origem" [ngModel]="leadSource()" (ngModelChange)="leadSource.set($event); resetLeads()">
            <mat-option value="">Todas as origens</mat-option>
            @for (s of sources; track s) {
              <mat-option [value]="s">{{ sourceLabel[s] }}</mat-option>
            }
          </mat-select>
          <mat-select class="ef-compact-select w-md" aria-label="Segmento" [ngModel]="leadSegment()" (ngModelChange)="leadSegment.set($event); resetLeads()">
            <mat-option value="">Todos os segmentos</mat-option>
            @for (s of segments; track s) {
              <mat-option [value]="s">{{ segmentLabel[s] }}</mat-option>
            }
          </mat-select>
        </div>
        <ef-data-table [ref]="leads" [columns]="leadColumns" [(query)]="leadQuery" [clickable]="true" (rowClick)="openLead($event)" [selected]="selectedLead()" caption="Leads" />
      </section>
    } @else {
      <section class="ef-panel" role="tabpanel" aria-label="Clientes">
        <div class="ef-panel__toolbar" role="search">
          <label class="ef-search">
            <span class="sr-only">Buscar cliente</span>
            <ef-icon name="search" [size]="14" />
            <input class="ef-input" type="search" placeholder="Razão social, nome fantasia ou CNPJ" [ngModel]="custSearch()" (ngModelChange)="custSearch.set($event); resetCustomers()" />
          </label>
          <mat-select class="ef-compact-select w-md" aria-label="Status do cliente" [ngModel]="custStatus()" (ngModelChange)="custStatus.set($event); resetCustomers()">
            @for (s of customerStatuses; track s.value) {
              <mat-option [value]="s.value">{{ s.label }}</mat-option>
            }
          </mat-select>
          <mat-select class="ef-compact-select w-md" aria-label="Segmento" [ngModel]="custSegment()" (ngModelChange)="custSegment.set($event); resetCustomers()">
            <mat-option value="">Todos os segmentos</mat-option>
            @for (s of segments; track s) {
              <mat-option [value]="s">{{ segmentLabel[s] }}</mat-option>
            }
          </mat-select>
          <mat-select class="ef-compact-select w-sm" aria-label="Submercado" [ngModel]="custSubmarket()" (ngModelChange)="custSubmarket.set($event); resetCustomers()">
            <mat-option value="">Todos submercados</mat-option>
            @for (s of submarkets; track s) {
              <mat-option [value]="s">{{ submarketLabel[s] }}</mat-option>
            }
          </mat-select>
        </div>
        <ef-data-table [ref]="customers" [columns]="customerColumns" [(query)]="custQuery" [clickable]="true" (rowClick)="openCustomer($event)" caption="Clientes" />
      </section>
    }

    <ef-drawer [open]="!!selectedLead()" (openChange)="$event || closeLead()" [title]="selectedLead()?.companyName ?? 'Lead'" eyebrow="Lead">
      @if (selectedLead(); as l) {
        <ef-async [ref]="leadDetail" skeleton="list" [rows]="6">
          <ng-template [efReady]="leadDetail" let-d>
            <div class="ef-stack">
              <div class="badges">
                <ef-status-badge [status]="d.status" />
                <span class="ef-muted">Score {{ d.score }}/100</span>
              </div>
              @if (d.personalDataMasked) {
                <p class="ef-note">Dados pessoais mascarados para o seu perfil (LGPD).</p>
              } @else {
                <p class="ef-note">Este acesso a dados pessoais foi registrado no log de auditoria (LGPD).</p>
              }
              <dl class="ef-dl">
                <dt>CNPJ</dt><dd class="mono">{{ d.cnpj ?? '—' }}</dd>
                <dt>Contato</dt><dd>{{ d.contactName ?? '—' }}</dd>
                <dt>E-mail</dt><dd>{{ d.email ?? '—' }}</dd>
                <dt>Telefone</dt><dd>{{ d.phone ?? '—' }}</dd>
                <dt>Origem</dt><dd>{{ lbl(sourceLabel, d.source) }}</dd>
                <dt>Segmento</dt><dd>{{ lbl(segmentLabel, d.segment) }}</dd>
                <dt>Submercado</dt><dd>{{ lbl(submarketLabel, d.submarket) }}{{ d.state ? ' · ' + d.state : '' }}</dd>
                <dt>Consumo estimado</dt><dd class="num">{{ d.estimatedMonthlyMwh | energy }}/mês</dd>
                <dt>Conta da distribuidora</dt><dd class="num">{{ d.currentDistributorBillBrl | money }}/mês</dd>
                <dt>Responsável</dt><dd>{{ d.ownerName ?? 'Sem responsável' }}</dd>
                <dt>Criado em</dt><dd>{{ d.createdAt | dateBr: true }}</dd>
                @if (d.disqualifiedReason) {
                  <dt>Motivo da desqualificação</dt><dd>{{ d.disqualifiedReason }}</dd>
                }
              </dl>
              <section>
                <h3 class="sub">Composição do score</h3>
                <dl class="ef-dl">
                  @for (b of breakdown(d); track b.label) {
                    <dt>{{ b.label }}</dt><dd class="num">{{ b.value }} pts</dd>
                  }
                </dl>
              </section>
            </div>
          </ng-template>
        </ef-async>
      }
      <div drawer-actions class="actions">
        @if (canWrite() && selectedLead(); as l) {
          @if (l.status === 'NEW' || l.status === 'QUALIFIED') {
            <button type="button" class="ef-btn ef-btn--danger ef-btn--sm" [disabled]="busy()" (click)="disqualify(l)">Desqualificar</button>
          }
          @if (l.status === 'NEW') {
            <button type="button" class="ef-btn ef-btn--primary ef-btn--sm" [disabled]="busy()" (click)="qualify(l)">Qualificar e criar oportunidade</button>
          }
        }
      </div>
    </ef-drawer>
  `,
  styles: `
    .w-md { width: 190px; }
    .w-sm { width: 170px; }
    .badges { display: flex; align-items: center; gap: var(--ef-space-3); }
    .sub { font-size: var(--ef-text-md); margin: 0 0 var(--ef-space-2); }
    .actions { display: flex; gap: var(--ef-space-2); justify-content: flex-end; width: 100%; }
  `,
})
export class CrmPage {
  readonly aba = input<string | undefined>(undefined);

  private readonly api = inject(CommercialApi);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  private readonly confirm = inject(Confirm);
  private readonly toast = inject(Toast);

  protected readonly tab = computed<Tab>(() => (this.aba() === 'clientes' ? 'clientes' : 'leads'));
  protected readonly canWrite = computed(() => this.auth.can('pipelineWrite'));
  protected readonly busy = signal(false);

  protected readonly leadStatuses = LEAD_STATUS_OPTIONS;
  protected readonly customerStatuses = CUSTOMER_STATUS_OPTIONS;
  protected readonly sources = LEAD_SOURCES;
  protected readonly segments = SEGMENTS;
  protected readonly submarkets = SUBMARKETS;
  protected readonly sourceLabel = LEAD_SOURCE_LABEL;
  protected readonly segmentLabel = SEGMENT_LABEL;
  protected readonly submarketLabel = SUBMARKET_LABEL;
  protected readonly lbl = label;

  // Leads
  protected readonly leadSearch = signal('');
  protected readonly leadStatus = signal('');
  protected readonly leadSource = signal('');
  protected readonly leadSegment = signal('');
  protected readonly leadQuery = signal(tableQuery(20, 'createdAt,desc'));
  private readonly leadQ = debounced(this.leadSearch);
  protected readonly leads = rxResource<Page<Lead>, object>({
    params: () => ({ ...this.leadQuery(), q: this.leadQ(), status: this.leadStatus(), source: this.leadSource(), segment: this.leadSegment() }),
    stream: ({ params }) => this.api.leads(params),
  });

  protected readonly selectedLead = signal<Lead | null>(null);
  protected readonly leadDetail = rxResource<LeadDetail | undefined, string | undefined>({
    params: () => this.selectedLead()?.id,
    stream: ({ params }) => (params ? this.api.lead(params) : of(undefined)),
  });

  protected readonly leadColumns: Column<Lead>[] = [
    { key: 'companyName', header: 'Empresa', type: 'strong', sortable: true, sub: (r) => r.contactName },
    { key: 'source', header: 'Origem', value: (r) => label(LEAD_SOURCE_LABEL, r.source), hideBelow: 'md' },
    { key: 'segment', header: 'Segmento', value: (r) => label(SEGMENT_LABEL, r.segment), sub: (r) => (r.submarket ? label(SUBMARKET_LABEL, r.submarket) : null), hideBelow: 'lg' },
    { key: 'estimatedMonthlyMwh', header: 'Consumo estimado', type: 'energy' },
    { key: 'score', header: 'Score', type: 'integer', sortable: true, tone: (r) => (r.score >= 70 ? 'positive' : r.score < 40 ? 'warning' : null) },
    { key: 'ownerName', header: 'Responsável', value: (r) => r.ownerName ?? 'Sem responsável', hideBelow: 'md' },
    { key: 'createdAt', header: 'Criado em', type: 'date', sortable: true, hideBelow: 'lg' },
    { key: 'status', header: 'Status', type: 'status', sortable: true },
  ];

  // Customers
  protected readonly custSearch = signal('');
  protected readonly custStatus = signal('');
  protected readonly custSegment = signal('');
  protected readonly custSubmarket = signal('');
  protected readonly custQuery = signal(tableQuery(20, 'legalName,asc'));
  private readonly custQ = debounced(this.custSearch);
  protected readonly customers = rxResource<Page<Customer>, object>({
    params: () => ({ ...this.custQuery(), q: this.custQ(), status: this.custStatus(), segment: this.custSegment(), submarket: this.custSubmarket() }),
    stream: ({ params }) => this.api.customers(params),
  });

  protected readonly customerColumns: Column<Customer>[] = [
    { key: 'legalName', header: 'Cliente', type: 'strong', sortable: true, sub: (r) => r.cnpj },
    { key: 'segment', header: 'Segmento', sortable: true, value: (r) => label(SEGMENT_LABEL, r.segment), sub: (r) => label(SIZE_LABEL, r.size) },
    { key: 'submarket', header: 'Submercado', value: (r) => label(SUBMARKET_LABEL, r.submarket), sub: (r) => r.state, hideBelow: 'md' },
    { key: 'creditLimitBrl', header: 'Limite de crédito', type: 'money', hideBelow: 'lg' },
    { key: 'riskRating', header: 'Rating', value: (r) => r.riskRating ?? '—', hideBelow: 'lg' },
    { key: 'accountManagerName', header: 'Gestor da conta', value: (r) => r.accountManagerName ?? '—', hideBelow: 'md' },
    { key: 'createdAt', header: 'Cliente desde', type: 'date', sortable: true, hideBelow: 'lg' },
    { key: 'status', header: 'Status', type: 'status' },
  ];

  setTab(t: Tab): void {
    this.router.navigate([], { queryParams: { aba: t === 'leads' ? null : t }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  resetLeads(): void {
    this.leadQuery.update((q) => ({ ...q, page: 0 }));
  }

  resetCustomers(): void {
    this.custQuery.update((q) => ({ ...q, page: 0 }));
  }

  openLead(l: Lead): void {
    this.selectedLead.set(l);
  }

  closeLead(): void {
    this.selectedLead.set(null);
  }

  openCustomer(c: Customer): void {
    this.router.navigate(['/comercial/crm/clientes', c.id]);
  }

  breakdown(d: LeadDetail): { label: string; value: number }[] {
    const b = d.scoreBreakdown;
    return [
      { label: 'Volume estimado', value: b.volume },
      { label: 'Conta da distribuidora', value: b.bill },
      { label: 'Origem', value: b.source },
      { label: 'Segmento', value: b.segment },
      { label: 'Completude cadastral', value: b.completeness },
    ];
  }

  qualify(l: Lead): void {
    this.confirm
      .ask({ title: 'Qualificar lead', message: `${l.companyName} será qualificado e uma oportunidade será criada na etapa "Lead qualificado" do pipeline.`, confirmLabel: 'Qualificar' })
      .pipe(
        filter(Boolean),
        switchMap(() => {
          this.busy.set(true);
          return this.api.qualifyLead(l.id, this.currentVersion(l));
        }),
      )
      .subscribe({
        next: (r) => {
          this.busy.set(false);
          this.selectedLead.set(r.lead);
          this.leads.reload();
          this.toast.success(r.opportunityId ? 'Lead qualificado e oportunidade criada no pipeline.' : 'Lead qualificado.');
        },
        error: (e) => this.fail(e, 'Não foi possível qualificar'),
      });
  }

  disqualify(l: Lead): void {
    this.confirm
      .ask({ title: 'Desqualificar lead', message: `Informe o motivo para desqualificar ${l.companyName}.`, confirmLabel: 'Desqualificar', tone: 'danger', reasonLabel: 'Motivo (mínimo 3 caracteres)' })
      .pipe(
        filter((r): r is string => typeof r === 'string' && r.length >= 3),
        switchMap((reason) => {
          this.busy.set(true);
          return this.api.disqualifyLead(l.id, this.currentVersion(l), reason);
        }),
      )
      .subscribe({
        next: (lead) => {
          this.busy.set(false);
          this.selectedLead.set(lead);
          this.leads.reload();
          this.toast.success('Lead desqualificado.');
        },
        error: (e) => this.fail(e, 'Não foi possível desqualificar'),
      });
  }

  private currentVersion(l: Lead): number {
    const d = this.leadDetail.hasValue() ? this.leadDetail.value() : undefined;
    return d && d.id === l.id ? d.version : l.version;
  }

  private fail(e: unknown, prefix: string): void {
    this.busy.set(false);
    this.leadDetail.reload();
    this.toast.error(e, prefix);
  }

}
