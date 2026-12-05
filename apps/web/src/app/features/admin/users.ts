import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { MatSelectModule } from '@angular/material/select';
import { CommercialApi, DirectoryUser, SalesRep } from '../../core/api/commercial.api';
import { Page } from '../../core/api/api-client';
import { ROLES, ROLE_LABELS, Role } from '../../core/auth/roles';
import { debounced } from '../../core/util/signals';
import { Column, tableQuery } from '../../shared/ui/data-table';
import { SHARED } from '../../shared/shared';

const SOURCE_LABEL: Record<string, string> = { KEYCLOAK_DEMO: 'Usuário de demonstração', SALES_REP: 'Equipe comercial' };
const roleLabel = (r: string) => ROLE_LABELS[r as Role] ?? r;

@Component({
  selector: 'ef-users',
  imports: [...SHARED, FormsModule, MatSelectModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ef-page-header title="Usuários" eyebrow="Administração" subtitle="Usuários da organização e seus papéis de acesso" />

    <div class="ef-stack">
      <p class="ef-note" role="note">
        <ef-icon name="lock" [size]="14" />
        <span>
          O Keycloak é a fonte de identidade: criação de usuários, senhas, MFA e atribuição de papéis são feitos no console do Keycloak (realm <span class="mono">energyflow</span>).
          Esta tela é uma projeção somente leitura mantida pelo serviço comercial.
        </span>
      </p>

      <section class="ef-panel">
        <div class="ef-panel__toolbar" role="search">
          <label class="ef-search">
            <span class="sr-only">Buscar usuário</span>
            <ef-icon name="search" [size]="14" />
            <input class="ef-input" type="search" placeholder="Nome ou usuário" [ngModel]="search()" (ngModelChange)="search.set($event); resetPage()" />
          </label>
          <mat-select class="ef-compact-select w-role" aria-label="Papel" [ngModel]="role()" (ngModelChange)="role.set($event); resetPage()">
            <mat-option value="">Todos os papéis</mat-option>
            @for (r of roles; track r) {
              <mat-option [value]="r">{{ roleLabels[r] }}</mat-option>
            }
          </mat-select>
        </div>
        <ef-data-table [ref]="users" [columns]="userColumns" [(query)]="query" caption="Usuários" />
      </section>

      <section class="ef-panel">
        <header class="ef-panel__header">
          <div>
            <h2 class="ef-panel__title">Equipe comercial</h2>
            <p class="ef-panel__subtitle">Vendedores e gerentes com a carteira aberta atribuída a cada um</p>
          </div>
        </header>
        @if (reps.error()) {
          <div class="ef-panel__body"><ef-error-state [error]="reps.error()" [compact]="true" (retry)="reps.reload()" /></div>
        } @else {
          <ef-data-table
            [rows]="reps.hasValue() ? (reps.value() ?? []) : null"
            [columns]="repColumns"
            [paginated]="false"
            maxHeight="480px"
            caption="Equipe comercial"
            emptyTitle="Nenhum vendedor cadastrado"
            [emptyMessage]="null"
          />
        }
      </section>
    </div>
  `,
  styles: `
    .w-role { width: 220px; }
  `,
})
export class UsersPage {
  private readonly api = inject(CommercialApi);

  protected readonly roles = ROLES;
  protected readonly roleLabels = ROLE_LABELS;
  protected readonly search = signal('');
  protected readonly role = signal('');
  protected readonly query = signal(tableQuery(20, 'name,asc'));
  private readonly q = debounced(this.search);

  protected readonly users = rxResource<Page<DirectoryUser>, object>({
    params: () => ({ ...this.query(), q: this.q(), role: this.role() }),
    stream: ({ params }) => this.api.users(params),
  });
  protected readonly reps = rxResource({ stream: () => this.api.salesReps() });

  protected readonly userColumns: Column<DirectoryUser>[] = [
    { key: 'name', header: 'Nome', type: 'strong', sortable: true, sub: (r) => r.email },
    { key: 'username', header: 'Usuário', type: 'mono', sortable: true },
    { key: 'roles', header: 'Papéis', value: (r) => r.roles.map(roleLabel).join(', ') || '—' },
    { key: 'source', header: 'Origem', value: (r) => SOURCE_LABEL[r.source] ?? r.source, sub: () => 'Gerenciado no Keycloak', hideBelow: 'md' },
    { key: 'active', header: 'Status', type: 'status', statusDomain: 'user', value: (r) => (r.active ? 'ACTIVE' : 'INACTIVE') },
  ];

  protected readonly repColumns: Column<SalesRep>[] = [
    { key: 'name', header: 'Nome', type: 'strong', sub: (r) => r.email },
    { key: 'role', header: 'Papel', value: (r) => roleLabel(r.role) },
    { key: 'openLeads', header: 'Leads abertos', type: 'integer' },
    { key: 'openOpportunities', header: 'Oportunidades', type: 'integer' },
    { key: 'weightedPipelineValueBrl', header: 'Pipeline ponderado', type: 'money', hideBelow: 'md' },
    { key: 'active', header: 'Status', type: 'status', statusDomain: 'user', value: (r) => (r.active ? 'ACTIVE' : 'INACTIVE') },
  ];

  resetPage(): void {
    this.query.update((q) => ({ ...q, page: 0 }));
  }
}
