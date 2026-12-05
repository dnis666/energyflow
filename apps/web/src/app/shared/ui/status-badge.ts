import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

export type Tone = 'neutral' | 'positive' | 'negative' | 'warning' | 'info' | 'accent';

interface StatusDef {
  label: string;
  tone: Tone;
}

const COMMON: Record<string, StatusDef> = {
  DRAFT: { label: 'Rascunho', tone: 'neutral' },
  PENDING_APPROVAL: { label: 'Aguardando aprovação', tone: 'warning' },
  PENDING: { label: 'Pendente', tone: 'warning' },
  APPROVED: { label: 'Aprovado', tone: 'info' },
  ACTIVE: { label: 'Ativo', tone: 'positive' },
  INACTIVE: { label: 'Inativo', tone: 'neutral' },
  EXPIRED: { label: 'Expirado', tone: 'neutral' },
  TERMINATED: { label: 'Rescindido', tone: 'negative' },
  RENEWED: { label: 'Renovado', tone: 'info' },
  SUSPENDED: { label: 'Suspenso', tone: 'warning' },
  OPEN: { label: 'Em aberto', tone: 'info' },
  ISSUED: { label: 'Emitida', tone: 'info' },
  PAID: { label: 'Paga', tone: 'positive' },
  PARTIALLY_PAID: { label: 'Parcialmente paga', tone: 'warning' },
  OVERDUE: { label: 'Vencida', tone: 'negative' },
  CANCELLED: { label: 'Cancelada', tone: 'neutral' },
  CANCELED: { label: 'Cancelada', tone: 'neutral' },
  CONFIRMED: { label: 'Confirmado', tone: 'positive' },
  FAILED: { label: 'Falhou', tone: 'negative' },
  REFUNDED: { label: 'Estornado', tone: 'neutral' },
  MATCHED: { label: 'Conciliado', tone: 'positive' },
  RECONCILED: { label: 'Conciliado', tone: 'positive' },
  UNMATCHED: { label: 'Não conciliado', tone: 'warning' },
  UNRECONCILED: { label: 'Não conciliado', tone: 'warning' },
  DIVERGENT: { label: 'Divergente', tone: 'negative' },
  PARTIAL: { label: 'Parcial', tone: 'warning' },
  NEW: { label: 'Novo', tone: 'info' },
  QUALIFIED: { label: 'Qualificado', tone: 'accent' },
  DISQUALIFIED: { label: 'Desqualificado', tone: 'neutral' },
  CONVERTED: { label: 'Convertido', tone: 'positive' },
  CHURNED: { label: 'Churn', tone: 'negative' },
  AT_RISK: { label: 'Em risco', tone: 'warning' },
  RESOLVED: { label: 'Resolvido', tone: 'positive' },
  CLOSED: { label: 'Encerrado', tone: 'neutral' },
  IN_PROGRESS: { label: 'Em andamento', tone: 'info' },
  WAITING_CUSTOMER: { label: 'Aguardando cliente', tone: 'neutral' },
  BREACHED: { label: 'SLA violado', tone: 'negative' },
  WITHIN_SLA: { label: 'No prazo', tone: 'positive' },
  LOW: { label: 'Baixo', tone: 'neutral' },
  MEDIUM: { label: 'Médio', tone: 'warning' },
  HIGH: { label: 'Alto', tone: 'negative' },
  CRITICAL: { label: 'Crítico', tone: 'negative' },
  HEALTHY: { label: 'Saudável', tone: 'positive' },
  ATTENTION: { label: 'Atenção', tone: 'warning' },
  CREDIT: { label: 'Crédito', tone: 'positive' },
  DEBIT: { label: 'Débito', tone: 'negative' },
  NEW_LEAD: { label: 'Novo lead', tone: 'neutral' },
  QUALIFIED_LEAD: { label: 'Lead qualificado', tone: 'info' },
  CONTACT_ESTABLISHED: { label: 'Contato estabelecido', tone: 'info' },
  PROPOSAL: { label: 'Proposta', tone: 'accent' },
  NEGOTIATION: { label: 'Negociação', tone: 'warning' },
  CONTRACT_SIGNED: { label: 'Contrato assinado', tone: 'positive' },
  LOST: { label: 'Perdido', tone: 'negative' },
  SCHEDULED: { label: 'Agendado', tone: 'info' },
  COMPLETED: { label: 'Concluído', tone: 'positive' },
  RUNNING: { label: 'Em execução', tone: 'info' },
  READY: { label: 'Pronto', tone: 'positive' },
  ENABLED: { label: 'Habilitado', tone: 'positive' },
  DISABLED: { label: 'Desabilitado', tone: 'neutral' },
  SUCCESS: { label: 'Sucesso', tone: 'positive' },
  DENIED: { label: 'Negado', tone: 'negative' },
  ABOVE: { label: 'Acima do contratado', tone: 'warning' },
  BELOW: { label: 'Abaixo do contratado', tone: 'info' },
  WITHIN: { label: 'Dentro da flexibilidade', tone: 'positive' },
  RENEGOTIATED: { label: 'Renegociada', tone: 'neutral' },
  REJECTED: { label: 'Rejeitado', tone: 'negative' },
  MISSING_IN_LEDGER: { label: 'Ausente no razão', tone: 'negative' },
  MISSING_AT_PROVIDER: { label: 'Ausente no extrato', tone: 'warning' },
  AMOUNT_MISMATCH: { label: 'Valor divergente', tone: 'negative' },
  PROSPECT: { label: 'Prospect', tone: 'info' },
  ON_TRACK: { label: 'No prazo', tone: 'positive' },
  MET: { label: 'SLA cumprido', tone: 'positive' },
  NOT_STARTED: { label: 'Não iniciado', tone: 'neutral' },
  DONE: { label: 'Concluído', tone: 'positive' },
  SKIPPED: { label: 'Dispensado', tone: 'neutral' },
};

const DOMAINS: Record<string, Record<string, StatusDef>> = {
  ticket: {
    OPEN: { label: 'Aberto', tone: 'warning' },
    CANCELLED: { label: 'Cancelado', tone: 'neutral' },
  },
  contract: {
    CANCELLED: { label: 'Cancelado', tone: 'neutral' },
  },
  payable: {
    OPEN: { label: 'A pagar', tone: 'info' },
    PAID: { label: 'Pago', tone: 'positive' },
    PARTIALLY_PAID: { label: 'Parcialmente pago', tone: 'warning' },
    OVERDUE: { label: 'Vencido', tone: 'negative' },
    CANCELLED: { label: 'Cancelado', tone: 'neutral' },
  },
  installment: {
    OPEN: { label: 'Em aberto', tone: 'info' },
    PAID: { label: 'Paga', tone: 'positive' },
    OVERDUE: { label: 'Vencida', tone: 'negative' },
  },
  payment: {
    PENDING: { label: 'Pendente', tone: 'warning' },
  },
  user: {
    ACTIVE: { label: 'Ativo', tone: 'positive' },
  },
  sla: {
    AT_RISK: { label: 'SLA em risco', tone: 'warning' },
    BREACHED: { label: 'SLA violado', tone: 'negative' },
  },
  priority: {
    LOW: { label: 'Baixa', tone: 'neutral' },
    MEDIUM: { label: 'Média', tone: 'info' },
    HIGH: { label: 'Alta', tone: 'warning' },
    CRITICAL: { label: 'Crítica', tone: 'negative' },
  },
  risk: {
    LOW: { label: 'Baixo', tone: 'positive' },
    MEDIUM: { label: 'Médio', tone: 'warning' },
    HIGH: { label: 'Alto', tone: 'negative' },
  },
  audit: {
    SUCCESS: { label: 'Sucesso', tone: 'positive' },
    FAILURE: { label: 'Falha', tone: 'negative' },
  },
};

export function statusDef(status: string | null | undefined, domain?: string): StatusDef {
  if (!status) return { label: '—', tone: 'neutral' };
  const key = status.toUpperCase();
  return (domain && DOMAINS[domain]?.[key]) || COMMON[key] || { label: humanize(status), tone: 'neutral' };
}

export function statusLabel(status: string | null | undefined, domain?: string): string {
  return statusDef(status, domain).label;
}

function humanize(s: string): string {
  const t = s.replace(/_/g, ' ').toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

@Component({
  selector: 'ef-status-badge',
  template: `<span class="dot" aria-hidden="true"></span>{{ label() ?? def().label }}`,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'ef-badge', '[attr.data-tone]': 'tone() ?? def().tone' },
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      height: 20px;
      padding: 0 8px;
      border-radius: var(--ef-radius-sm);
      font-size: var(--ef-text-sm);
      font-weight: var(--ef-weight-medium);
      line-height: 1;
      white-space: nowrap;
      background: var(--ef-color-neutral-badge);
      color: var(--ef-color-neutral-badge-text);
    }
    .dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: currentColor;
      opacity: 0.85;
    }
    :host([data-tone='positive']) { background: var(--ef-color-positive-subtle); color: var(--ef-color-positive); }
    :host([data-tone='negative']) { background: var(--ef-color-negative-subtle); color: var(--ef-color-negative); }
    :host([data-tone='warning']) { background: var(--ef-color-warning-subtle); color: var(--ef-color-warning); }
    :host([data-tone='info']) { background: var(--ef-color-info-subtle); color: var(--ef-color-info); }
    :host([data-tone='accent']) { background: var(--ef-color-accent-subtle); color: var(--ef-color-accent); }
  `,
})
export class StatusBadge {
  readonly status = input<string | null | undefined>(null);
  readonly domain = input<string | undefined>(undefined);
  readonly label = input<string | undefined>(undefined);
  readonly tone = input<Tone | undefined>(undefined);
  protected readonly def = computed(() => statusDef(this.status(), this.domain()));
}
