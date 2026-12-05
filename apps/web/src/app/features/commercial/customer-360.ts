import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { CommercialApi, CustomerContract, CustomerDetail, HealthComponent } from '../../core/api/commercial.api';
import { formatDate, formatDecimal, formatEnergy, formatMoney, formatMoneyCompact } from '../../core/format/format';
import { Column } from '../../shared/ui/data-table';
import { SHARED } from '../../shared/shared';
import { HEALTH_COMPONENT_LABEL, RISK_FACTOR_LABEL, SEGMENT_LABEL, SIZE_LABEL, SUBMARKET_LABEL, TIMELINE_CATEGORY_LABEL, label } from './labels';

const TIMELINE_SIZE = 15;

@Component({
  selector: 'ef-customer-360',
  imports: [...SHARED, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <nav class="crumbs" aria-label="Navegação estrutural">
      <a routerLink="/comercial/crm" [queryParams]="{ aba: 'clientes' }">CRM · Clientes</a>
      <span aria-hidden="true">/</span>
      <span>{{ c()?.legalName ?? 'Cliente' }}</span>
    </nav>

    <ef-async [ref]="customer" skeleton="kpis" [rows]="4" [isEmpty]="never">
      <ng-template [efReady]="customer" let-c>
        <ef-page-header [title]="c.legalName" eyebrow="Cliente 360" [subtitle]="subtitle(c)">
          <div header-actions class="head-badges">
            <ef-status-badge [status]="c.status" />
            @if (health.hasValue()) {
              <ef-status-badge [status]="health.value()?.band" [label]="'Health ' + health.value()?.score" />
            }
          </div>
        </ef-page-header>

        <div class="ef-stack">
          <div class="ef-kpi-row">
            <ef-kpi label="Contratos ativos" [value]="int(c.activeContracts.count)" [hint]="mwh(c.activeContracts.monthlyVolumeMwh) + '/mês'" />
            <ef-kpi label="Receita mensal contratada" [value]="moneyC(c.activeContracts.monthlyRevenueBrl)" [exact]="money(c.activeContracts.monthlyRevenueBrl)" />
            @if (c.financialSnapshot; as f) {
              <ef-kpi label="Em aberto" [value]="moneyC(f.openAmount)" [exact]="money(f.openAmount)" [hint]="int(f.invoiceCount) + ' faturas no histórico'" />
              <ef-kpi
                label="Vencido"
                [value]="moneyC(f.overdueAmount)"
                [exact]="money(f.overdueAmount)"
                [hint]="int(f.overdueInvoiceCount) + ' faturas vencidas'"
                [tone]="f.overdueInvoiceCount > 0 ? 'negative' : 'neutral'"
              />
              <ef-kpi label="Pagamentos" [value]="int(f.onTimePaymentCount) + ' em dia'" [hint]="int(f.latePaymentCount) + ' em atraso · ' + int(f.failedPaymentCount) + ' falhas'" [tone]="f.latePaymentCount > f.onTimePaymentCount ? 'warning' : 'neutral'" />
            } @else {
              <ef-kpi label="Situação financeira" value="Sem histórico" hint="Nenhuma fatura projetada para este cliente" />
            }
          </div>

          <div class="ef-grid-main-side">
            <div class="ef-stack">
              <section class="ef-panel">
                <header class="ef-panel__header"><h2 class="ef-panel__title">Perfil</h2></header>
                <div class="ef-panel__body">
                  <dl class="ef-dl ef-dl--cols">
                    <div><dt>CNPJ</dt><dd class="mono">{{ c.cnpj ?? '—' }}</dd></div>
                    <div><dt>Nome fantasia</dt><dd>{{ c.tradeName ?? '—' }}</dd></div>
                    <div><dt>Segmento</dt><dd>{{ lbl(segmentLabel, c.segment) }}</dd></div>
                    <div><dt>Porte</dt><dd>{{ lbl(sizeLabel, c.size) }}</dd></div>
                    <div><dt>Submercado</dt><dd>{{ lbl(submarketLabel, c.submarket) }}{{ c.state ? ' · ' + c.state : '' }}</dd></div>
                    <div><dt>Gestor da conta</dt><dd>{{ c.accountManagerName ?? '—' }}</dd></div>
                    <div><dt>Limite de crédito</dt><dd class="num">{{ c.creditLimitBrl | money }}</dd></div>
                    <div><dt>Rating de risco</dt><dd>{{ c.riskRating ?? '—' }}</dd></div>
                    <div><dt>Cliente desde</dt><dd>{{ c.createdAt | dateBr }}</dd></div>
                    @if (c.financialSnapshot?.lastPaymentAt) {
                      <div><dt>Último pagamento</dt><dd>{{ c.financialSnapshot?.lastPaymentAt | dateBr }}</dd></div>
                    }
                    @if (c.churnedAt) {
                      <div><dt>Churn em</dt><dd class="ef-negative">{{ c.churnedAt | dateBr }}</dd></div>
                    }
                  </dl>
                </div>
              </section>

              <section class="ef-panel">
                <header class="ef-panel__header">
                  <div>
                    <h2 class="ef-panel__title">Contratos</h2>
                    <p class="ef-panel__subtitle">Projeção dos contratos de energia deste cliente</p>
                  </div>
                </header>
                @if (contracts.error()) {
                  <div class="ef-panel__body"><ef-error-state [error]="contracts.error()" [compact]="true" (retry)="contracts.reload()" /></div>
                } @else {
                <ef-data-table
                  [rows]="contracts.hasValue() ? (contracts.value() ?? []) : null"
                  [columns]="contractColumns"
                  [paginated]="false"
                  [clickable]="canOpenContracts()"
                  (rowClick)="openContract($event)"
                  caption="Contratos do cliente"
                  emptyTitle="Nenhum contrato registrado"
                  [emptyMessage]="null"
                />
                }
              </section>

              <section class="ef-panel">
                <header class="ef-panel__header">
                  <div>
                    <h2 class="ef-panel__title">Linha do tempo</h2>
                    <p class="ef-panel__subtitle">Eventos comerciais, financeiros, de energia e de atendimento</p>
                  </div>
                </header>
                <div class="ef-panel__body">
                  <div class="ef-tabs compact-tabs" role="tablist" aria-label="Categoria da linha do tempo">
                    @for (t of categories; track t.value) {
                      <button type="button" role="tab" [attr.aria-selected]="category() === t.value" (click)="setCategory(t.value)">{{ t.label }}</button>
                    }
                  </div>
                  <ef-async [ref]="timeline" skeleton="list" [rows]="5" emptyTitle="Nenhum evento nesta categoria">
                    <ng-template [efReady]="timeline" let-t>
                      <ol class="timeline">
                        @for (e of t.items; track e.id) {
                          <li>
                            <span class="marker" [attr.data-cat]="e.category" aria-hidden="true"></span>
                            <div class="t-head">
                              <strong>{{ e.title }}</strong>
                              <time [attr.datetime]="e.occurredAt">{{ e.occurredAt | dateBr: true }}</time>
                            </div>
                            <span class="ef-muted">{{ lbl(categoryLabel, e.category) }}</span>
                          </li>
                        }
                      </ol>
                      @if (t.total > t.size) {
                        <div class="pager">
                          <button type="button" class="ef-btn ef-btn--ghost ef-btn--sm" [disabled]="t.page === 0" (click)="timelinePage.set(t.page - 1)">Anteriores</button>
                          <span class="ef-muted">Página {{ t.page + 1 }} de {{ pages(t.total, t.size) }}</span>
                          <button type="button" class="ef-btn ef-btn--ghost ef-btn--sm" [disabled]="(t.page + 1) * t.size >= t.total" (click)="timelinePage.set(t.page + 1)">Próximos</button>
                        </div>
                      }
                    </ng-template>
                  </ef-async>
                </div>
              </section>
            </div>

            <div class="ef-stack">
              <section class="ef-panel">
                <header class="ef-panel__header">
                  <div>
                    <h2 class="ef-panel__title">Saúde do cliente</h2>
                    <p class="ef-panel__subtitle">Health score ponderado e risco de churn</p>
                  </div>
                </header>
                <div class="ef-panel__body">
                  <ef-async [ref]="health" skeleton="list" [rows]="5" [isEmpty]="never">
                    <ng-template [efReady]="health" let-h>
                      <div class="score">
                        <span class="score__value num">{{ h.score }}</span>
                        <span class="ef-muted">/100</span>
                        <ef-status-badge [status]="h.band" />
                      </div>
                      <ul class="components">
                        @for (comp of h.components; track comp.name) {
                          <li>
                            <div class="comp-head">
                              <span>{{ lbl(componentLabel, comp.name) }} <span class="ef-muted">· peso {{ weight(comp) }}</span></span>
                              <span class="num">{{ comp.score ?? '—' }}</span>
                            </div>
                            <div class="ef-bar" [attr.data-tone]="tone(comp.score)"><span [style.width.%]="comp.score ?? 0"></span></div>
                          </li>
                        }
                      </ul>
                      <h3 class="ef-section-title">Risco de churn</h3>
                      <div class="risk">
                        <ef-status-badge [status]="h.churnRisk.level" domain="risk" [label]="'Risco ' + riskLabel(h.churnRisk.level)" />
                        <span class="ef-muted">score {{ h.churnRisk.score }}/100</span>
                      </div>
                      @if (h.churnRisk.factors.length) {
                        <ul class="factors">
                          @for (f of h.churnRisk.factors; track f.code) {
                            <li><span>{{ lbl(factorLabel, f.code) }}</span><span class="num ef-muted">+{{ f.weight }}</span></li>
                          }
                        </ul>
                      } @else {
                        <p class="ef-muted small">Nenhum fator de risco identificado.</p>
                      }
                    </ng-template>
                  </ef-async>
                </div>
              </section>

              <section class="ef-panel">
                <header class="ef-panel__header"><h2 class="ef-panel__title">Contatos</h2></header>
                <div class="ef-panel__body">
                  @if (c.contacts.length) {
                    @if (c.contacts[0]?.personalDataMasked) {
                      <p class="ef-note">Dados pessoais mascarados para o seu perfil (LGPD).</p>
                    }
                    <ul class="contacts">
                      @for (p of c.contacts; track p.id) {
                        <li>
                          <div><strong>{{ p.name }}</strong> @if (p.primary) {<span class="ef-muted">· principal</span>}</div>
                          <div class="ef-muted">{{ p.role ?? 'Sem cargo informado' }}</div>
                          <div class="small">{{ p.email ?? '—' }} · {{ p.phone ?? '—' }}</div>
                        </li>
                      }
                    </ul>
                  } @else {
                    <ef-empty-state title="Nenhum contato cadastrado" />
                  }
                </div>
              </section>

              <section class="ef-panel">
                <header class="ef-panel__header"><h2 class="ef-panel__title">Unidades consumidoras</h2></header>
                <div class="ef-panel__body">
                  @if (c.consumerUnits.length) {
                    <ul class="contacts">
                      @for (u of c.consumerUnits; track u.id) {
                        <li>
                          <div><strong class="mono">{{ u.code }}</strong></div>
                          <div class="ef-muted">{{ u.distributor ?? '—' }} · {{ lbl(submarketLabel, u.submarket) }} · {{ u.voltageClass ?? '—' }}</div>
                          <div class="small">Demanda contratada: {{ u.contractedDemandKw | dec: 0 }} kW</div>
                        </li>
                      }
                    </ul>
                  } @else {
                    <ef-empty-state title="Nenhuma unidade consumidora" />
                  }
                </div>
              </section>
            </div>
          </div>
        </div>
      </ng-template>
    </ef-async>
  `,
  styleUrl: './customer-360.scss',
})
export class Customer360Page {
  readonly id = input.required<string>();

  private readonly api = inject(CommercialApi);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  protected readonly customer = rxResource({ params: () => this.id(), stream: ({ params }) => this.api.customer(params) });
  protected readonly contracts = rxResource({ params: () => this.id(), stream: ({ params }) => this.api.customerContracts(params) });
  protected readonly health = rxResource({ params: () => this.id(), stream: ({ params }) => this.api.customerHealth(params) });

  protected readonly category = signal('');
  protected readonly timelinePage = signal(0);
  protected readonly timeline = rxResource({
    params: () => ({ id: this.id(), category: this.category(), page: this.timelinePage(), size: TIMELINE_SIZE }),
    stream: ({ params }) => this.api.customerTimeline(params.id, { category: params.category, page: params.page, size: params.size }),
  });

  protected readonly c = computed<CustomerDetail | null>(() => (this.customer.hasValue() ? (this.customer.value() ?? null) : null));
  protected readonly canOpenContracts = computed(() => this.auth.can('energy'));

  protected readonly categories = [
    { value: '', label: 'Todos' },
    { value: 'CRM', label: 'Comercial' },
    { value: 'FINANCIAL', label: 'Financeiro' },
    { value: 'ENERGY', label: 'Energia' },
    { value: 'CX', label: 'Atendimento' },
  ];
  protected readonly segmentLabel = SEGMENT_LABEL;
  protected readonly sizeLabel = SIZE_LABEL;
  protected readonly submarketLabel = SUBMARKET_LABEL;
  protected readonly categoryLabel = TIMELINE_CATEGORY_LABEL;
  protected readonly componentLabel = HEALTH_COMPONENT_LABEL;
  protected readonly factorLabel = RISK_FACTOR_LABEL;
  protected readonly lbl = label;
  protected readonly never = () => false;
  protected readonly int = (v: number) => formatDecimal(v, 0);
  protected readonly mwh = (v: string) => formatEnergy(v);
  protected readonly money = formatMoney;
  protected readonly moneyC = formatMoneyCompact;
  protected readonly riskLabel = (l: string) => ({ HIGH: 'alto', MEDIUM: 'médio', LOW: 'baixo' })[l] ?? l;
  protected readonly weight = (c: HealthComponent) => `${Math.round(c.weight * 100)}%`;
  protected readonly tone = (s: number | null) => (s == null ? null : s < 40 ? 'negative' : s < 70 ? 'warning' : null);
  protected readonly pages = (total: number, size: number) => Math.max(1, Math.ceil(total / size));

  protected readonly contractColumns: Column<CustomerContract>[] = [
    { key: 'code', header: 'Contrato', type: 'mono' },
    { key: 'monthlyVolumeMwh', header: 'Volume mensal', type: 'energy' },
    { key: 'priceBrlMwh', header: 'Preço (R$/MWh)', type: 'money' },
    { key: 'startDate', header: 'Vigência', type: 'date', sub: (r) => `até ${formatDate(r.endDate)}` },
    { key: 'status', header: 'Status', type: 'status', statusDomain: 'contract' },
  ];

  subtitle(c: CustomerDetail): string {
    return [c.tradeName, label(SEGMENT_LABEL, c.segment), label(SUBMARKET_LABEL, c.submarket)].filter(Boolean).join(' · ');
  }

  setCategory(v: string): void {
    this.category.set(v);
    this.timelinePage.set(0);
  }

  openContract(k: CustomerContract): void {
    if (this.canOpenContracts()) this.router.navigate(['/energia/contratos', k.id]);
  }
}
