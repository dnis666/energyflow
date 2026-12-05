import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { CommercialApi, PersonalDataAccess } from '../../core/api/commercial.api';
import { Column, tableQuery } from '../../shared/ui/data-table';
import { SHARED } from '../../shared/shared';

const RESOURCE_LABEL: Record<string, string> = { LEAD: 'Lead', CONTACT: 'Contato de cliente', CUSTOMER_CONTACT: 'Contato de cliente', CUSTOMER: 'Cliente' };
const FIELD_LABEL: Record<string, string> = { email: 'e-mail', phone: 'telefone', cnpj: 'CNPJ', contactName: 'nome do contato', name: 'nome' };

@Component({
  selector: 'ef-audit-log',
  imports: [...SHARED],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ef-page-header
      title="Auditoria de dados pessoais"
      eyebrow="Administração"
      subtitle="Registro de cada leitura de dados pessoais desmascarados (LGPD), gravado pelo serviço comercial"
    />
    <section class="ef-panel">
      <div class="ef-panel__toolbar">
        <p class="ef-muted note">
          Cada linha corresponde a uma requisição que retornou e-mail, telefone ou outros dados pessoais sem máscara. Use o Correlation ID para rastrear a requisição nos logs e traces.
        </p>
      </div>
      <ef-data-table
        [ref]="log"
        [columns]="columns"
        [(query)]="query"
        caption="Acessos a dados pessoais"
        emptyTitle="Nenhum acesso registrado"
        emptyMessage="Acessos a dados pessoais desmascarados aparecerão aqui."
      />
    </section>
  `,
  styles: `
    .note { margin: 0; font-size: var(--ef-text-sm); max-width: 90ch; }
  `,
})
export class AuditLogPage {
  private readonly api = inject(CommercialApi);
  protected readonly query = signal(tableQuery(25, 'accessedAt,desc'));
  protected readonly log = rxResource({ params: () => this.query(), stream: ({ params }) => this.api.personalDataAccessLog(params) });

  protected readonly columns: Column<PersonalDataAccess>[] = [
    { key: 'accessedAt', header: 'Data e hora', type: 'datetime', sortable: true },
    { key: 'username', header: 'Usuário', type: 'strong', value: (r) => r.username ?? r.userId, sub: (r) => (r.username ? r.userId : null) },
    { key: 'resourceType', header: 'Recurso', value: (r) => RESOURCE_LABEL[r.resourceType] ?? r.resourceType, sub: (r) => r.resourceId },
    { key: 'fields', header: 'Campos expostos', value: (r) => r.fields.map((f) => FIELD_LABEL[f] ?? f).join(', ') },
    { key: 'correlationId', header: 'Correlation ID', type: 'mono', value: (r) => r.correlationId ?? '—', hideBelow: 'lg' },
  ];
}
