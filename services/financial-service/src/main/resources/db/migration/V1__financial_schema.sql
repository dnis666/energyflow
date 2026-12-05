-- Chart of accounts --------------------------------------------------------------------------
create table account (
    code        varchar(16) primary key,
    name        text        not null,
    type        varchar(16) not null check (type in ('ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE')),
    normal_side char(1)     not null check (normal_side in ('D', 'C'))
);

insert into account (code, name, type, normal_side) values
    ('1.1.01', 'Bancos', 'ASSET', 'D'),
    ('1.1.02', 'Contas a Receber de Clientes', 'ASSET', 'D'),
    ('1.1.03', 'CCEE a Receber', 'ASSET', 'D'),
    ('2.1.01', 'Fornecedores de Energia a Pagar', 'LIABILITY', 'C'),
    ('2.1.02', 'CCEE a Pagar', 'LIABILITY', 'C'),
    ('3.1.01', 'Receita de Venda de Energia', 'REVENUE', 'C'),
    ('3.2.01', 'Receitas Financeiras (multa e juros)', 'REVENUE', 'C'),
    ('4.1.01', 'Custo de Compra de Energia', 'EXPENSE', 'D'),
    ('4.1.02', 'Custo de Liquidação/Exposição CCEE', 'EXPENSE', 'D'),
    ('4.2.01', 'Tarifas Bancárias', 'EXPENSE', 'D');

-- Double-entry ledger ------------------------------------------------------------------------
create table journal_entry (
    id             uuid primary key,
    org_id         uuid         not null,
    entry_date     date         not null,
    description    text         not null,
    source_type    varchar(32)  not null,
    source_id      uuid         not null,
    reversal_of    uuid references journal_entry (id),
    correlation_id varchar(128),
    created_by     varchar(128) not null,
    posted_at      timestamptz  not null default now(),
    constraint ux_journal_entry_source unique (org_id, source_type, source_id),
    constraint ux_journal_entry_reversal unique (reversal_of)
);
create index ix_journal_entry_org_date on journal_entry (org_id, entry_date);

create table journal_line (
    id           bigserial primary key,
    entry_id     uuid          not null references journal_entry (id),
    org_id       uuid          not null,
    entry_date   date          not null,
    account_code varchar(16)   not null references account (code),
    side         char(1)       not null check (side in ('D', 'C')),
    amount       numeric(18, 2) not null check (amount > 0),
    customer_id  uuid
);
create index ix_journal_line_entry on journal_line (entry_id);
create index ix_journal_line_org_account_date on journal_line (org_id, account_code, entry_date) include (side, amount);

create function ledger_reject_mutation() returns trigger language plpgsql as $$
begin
    raise exception 'ledger rows are immutable (% on %); post a reversal entry instead', tg_op, tg_table_name
        using errcode = 'P0001';
end;
$$;

create trigger trg_journal_entry_immutable before update or delete on journal_entry
    for each row execute function ledger_reject_mutation();
create trigger trg_journal_line_immutable before update or delete on journal_line
    for each row execute function ledger_reject_mutation();
create trigger trg_journal_entry_no_truncate before truncate on journal_entry
    for each statement execute function ledger_reject_mutation();
create trigger trg_journal_line_no_truncate before truncate on journal_line
    for each statement execute function ledger_reject_mutation();

create function ledger_check_entry_balance() returns trigger language plpgsql as $$
declare
    v_debit  numeric(18, 2);
    v_credit numeric(18, 2);
    v_lines  integer;
begin
    select coalesce(sum(amount) filter (where side = 'D'), 0),
           coalesce(sum(amount) filter (where side = 'C'), 0),
           count(*)
      into v_debit, v_credit, v_lines
      from journal_line
     where entry_id = new.entry_id;
    if v_lines < 2 or v_debit <> v_credit then
        raise exception 'unbalanced journal entry %: debits % credits % lines %', new.entry_id, v_debit, v_credit, v_lines
            using errcode = '23514';
    end if;
    return null;
end;
$$;

create constraint trigger trg_journal_line_balanced after insert on journal_line
    deferrable initially deferred
    for each row execute function ledger_check_entry_balance();

create function ledger_check_entry_has_lines() returns trigger language plpgsql as $$
begin
    if not exists (select 1 from journal_line where entry_id = new.id) then
        raise exception 'journal entry % has no lines', new.id using errcode = '23514';
    end if;
    return null;
end;
$$;

create constraint trigger trg_journal_entry_has_lines after insert on journal_entry
    deferrable initially deferred
    for each row execute function ledger_check_entry_has_lines();

-- Customer and supplier projections ----------------------------------------------------------
create table customer_account (
    id           uuid primary key,
    org_id       uuid           not null,
    legal_name   text           not null,
    cnpj         varchar(18)    not null,
    credit_limit numeric(18, 2) not null default 0,
    risk_rating  varchar(2),
    status       varchar(16)    not null default 'ACTIVE',
    updated_at   timestamptz    not null default now()
);
create index ix_customer_account_org on customer_account (org_id, legal_name);

create table supplier (
    id         uuid primary key,
    org_id     uuid        not null,
    name       text        not null,
    cnpj       varchar(18) not null,
    updated_at timestamptz not null default now()
);
create index ix_supplier_org on supplier (org_id);

create table contract_terms (
    id                 uuid primary key,
    org_id             uuid           not null,
    code               varchar(32)    not null,
    type               varchar(8)     not null check (type in ('SALE', 'PURCHASE')),
    counterparty_id    uuid           not null,
    counterparty_name  text           not null,
    submarket          varchar(2)     not null,
    start_date         date           not null,
    end_date           date           not null,
    monthly_volume_mwh numeric(14, 3) not null,
    price_brl_mwh      numeric(14, 2) not null,
    flexibility_pct    numeric(5, 2)  not null,
    billing_day        integer        not null,
    payment_term_days  integer        not null,
    status             varchar(20)    not null,
    terminated_at      timestamptz,
    updated_at         timestamptz    not null default now()
);
create index ix_contract_terms_org on contract_terms (org_id, type, status);
create index ix_contract_terms_counterparty on contract_terms (counterparty_id);

-- Billing (receivable) and payable schedules --------------------------------------------------
create table billing_schedule (
    id                 uuid primary key,
    org_id             uuid           not null,
    contract_id        uuid           not null,
    customer_id        uuid           not null,
    competence         char(7)        not null,
    planned_issue_date date           not null,
    planned_due_date   date           not null,
    expected_amount    numeric(18, 2) not null,
    status             varchar(12)    not null check (status in ('PENDING', 'INVOICED', 'CANCELLED')),
    invoice_id         uuid,
    updated_at         timestamptz    not null default now(),
    constraint ux_billing_schedule unique (contract_id, competence)
);
create index ix_billing_schedule_org_status on billing_schedule (org_id, status, planned_due_date);

create table payable_schedule (
    id               uuid primary key,
    org_id           uuid           not null,
    contract_id      uuid           not null,
    supplier_id      uuid           not null,
    competence       char(7)        not null,
    planned_due_date date           not null,
    expected_amount  numeric(18, 2) not null,
    status           varchar(12)    not null check (status in ('PENDING', 'BILLED', 'CANCELLED')),
    updated_at       timestamptz    not null default now(),
    constraint ux_payable_schedule unique (contract_id, competence)
);
create index ix_payable_schedule_org_status on payable_schedule (org_id, status, planned_due_date);

-- Receivables --------------------------------------------------------------------------------
create table document_sequence (
    org_id     uuid        not null,
    prefix     varchar(8)  not null,
    next_value bigint      not null,
    primary key (org_id, prefix)
);

create table installment_plan (
    id              uuid primary key,
    org_id          uuid           not null,
    customer_id     uuid           not null,
    principal       numeric(18, 2) not null,
    late_fees       numeric(18, 2) not null,
    total           numeric(18, 2) not null,
    installments    integer        not null check (installments between 1 and 36),
    first_due_date  date           not null,
    created_by      varchar(128)   not null,
    created_at      timestamptz    not null default now()
);
create index ix_installment_plan_org on installment_plan (org_id, customer_id);

create table invoice (
    id                  uuid primary key,
    org_id              uuid           not null,
    number              varchar(32)    not null,
    kind                varchar(12)    not null check (kind in ('ENERGY', 'LATE_FEE', 'INSTALLMENT')),
    contract_id         uuid,
    customer_id         uuid           not null,
    competence          char(7),
    issue_date          date           not null,
    due_date            date           not null,
    amount              numeric(18, 2) not null check (amount > 0),
    paid_amount         numeric(18, 2) not null default 0 check (paid_amount >= 0),
    status              varchar(16)    not null check (status in ('OPEN', 'PARTIALLY_PAID', 'PAID', 'OVERDUE', 'CANCELLED', 'RENEGOTIATED')),
    source              varchar(12)    not null check (source in ('EVENT', 'MANUAL', 'SEED', 'SYSTEM')),
    origin_invoice_id   uuid references invoice (id),
    installment_plan_id uuid references installment_plan (id),
    installment_number  integer,
    version             bigint         not null default 0,
    created_at          timestamptz    not null default now(),
    updated_at          timestamptz    not null default now(),
    constraint ux_invoice_number unique (org_id, number),
    constraint ck_invoice_not_overpaid check (paid_amount <= amount),
    constraint ck_invoice_energy_has_contract check (kind <> 'ENERGY' or (contract_id is not null and competence is not null))
);
create unique index ux_invoice_contract_competence on invoice (contract_id, competence)
    where kind = 'ENERGY' and status <> 'CANCELLED';
create index ix_invoice_org_status_due on invoice (org_id, status, due_date) include (amount, paid_amount, kind, customer_id);
create index ix_invoice_org_customer on invoice (org_id, customer_id);
create index ix_invoice_org_issue on invoice (org_id, issue_date);

create table installment_plan_origin (
    plan_id     uuid           not null references installment_plan (id),
    invoice_id  uuid           not null references invoice (id),
    outstanding numeric(18, 2) not null,
    primary key (plan_id, invoice_id)
);

create table invoice_item (
    id                 uuid primary key,
    invoice_id         uuid           not null references invoice (id),
    description        text           not null,
    quantity_mwh       numeric(14, 3),
    unit_price_brl_mwh numeric(14, 2),
    amount             numeric(18, 2) not null
);
create index ix_invoice_item_invoice on invoice_item (invoice_id);

-- Payments -----------------------------------------------------------------------------------
create table payment_charge (
    id                 uuid primary key,
    org_id             uuid           not null,
    invoice_id         uuid           not null references invoice (id),
    amount             numeric(18, 2) not null check (amount > 0),
    method             varchar(8)     not null check (method in ('PIX', 'BOLETO')),
    status             varchar(12)    not null check (status in ('PENDING', 'CONFIRMED', 'FAILED', 'REJECTED')),
    provider_reference varchar(64)    not null unique,
    payment_code       text           not null,
    failure_reason     text,
    expires_at         timestamptz    not null,
    version            bigint         not null default 0,
    created_at         timestamptz    not null default now(),
    updated_at         timestamptz    not null default now()
);
create index ix_payment_charge_invoice on payment_charge (invoice_id);

create table payment (
    id                 uuid primary key,
    org_id             uuid           not null,
    invoice_id         uuid           not null references invoice (id),
    customer_id        uuid           not null,
    charge_id          uuid unique references payment_charge (id),
    amount             numeric(18, 2) not null check (amount > 0),
    fee_amount         numeric(18, 2) not null default 0 check (fee_amount >= 0),
    method             varchar(8)     not null check (method in ('PIX', 'BOLETO', 'TED')),
    paid_at            timestamptz    not null,
    provider_reference varchar(64)    not null,
    status             varchar(12)    not null check (status in ('CONFIRMED')),
    reconciled         boolean        not null default false,
    created_at         timestamptz    not null default now(),
    constraint ux_payment_provider_reference unique (org_id, provider_reference)
);
create index ix_payment_org_paid_at on payment (org_id, paid_at) include (amount, fee_amount);
create index ix_payment_invoice on payment (invoice_id);

create table payment_attempt (
    id                 uuid primary key,
    org_id             uuid           not null,
    invoice_id         uuid           not null references invoice (id),
    charge_id          uuid,
    amount             numeric(18, 2) not null,
    method             varchar(8)     not null,
    attempted_at       timestamptz    not null,
    status             varchar(12)    not null check (status in ('CONFIRMED', 'FAILED', 'REJECTED')),
    failure_reason     text,
    provider_reference varchar(64)
);
create index ix_payment_attempt_invoice on payment_attempt (invoice_id);

create table provider_webhook_event (
    provider_event_id varchar(64) primary key,
    provider_reference varchar(64) not null,
    event_type        varchar(32) not null,
    payload           text        not null,
    received_at       timestamptz not null default now(),
    outcome           varchar(32) not null
);

-- Payables -----------------------------------------------------------------------------------
create table supplier_bill (
    id          uuid primary key,
    org_id      uuid           not null,
    contract_id uuid           not null,
    supplier_id uuid           not null,
    competence  char(7)        not null,
    issue_date  date           not null,
    due_date    date           not null,
    volume_mwh  numeric(14, 3) not null,
    amount      numeric(18, 2) not null check (amount > 0),
    paid_amount numeric(18, 2) not null default 0,
    status      varchar(16)    not null check (status in ('OPEN', 'PAID', 'PARTIALLY_PAID')),
    version     bigint         not null default 0,
    constraint ck_supplier_bill_not_overpaid check (paid_amount <= amount),
    constraint ux_supplier_bill unique (contract_id, competence)
);
create index ix_supplier_bill_org_status on supplier_bill (org_id, status, due_date) include (amount, paid_amount);

create table supplier_payment (
    id      uuid primary key,
    org_id  uuid           not null,
    bill_id uuid           not null references supplier_bill (id),
    amount  numeric(18, 2) not null check (amount > 0),
    paid_at timestamptz    not null,
    method  varchar(8)     not null
);
create index ix_supplier_payment_org on supplier_payment (org_id, paid_at);

-- CCEE-like settlements (simulated) ----------------------------------------------------------
create table settlement (
    id               uuid primary key,
    org_id           uuid           not null,
    competence       char(7)        not null,
    submarket        varchar(2)     not null,
    purchased_mwh    numeric(14, 3) not null,
    sold_mwh         numeric(14, 3) not null,
    net_position_mwh numeric(14, 3) not null,
    pld_brl_mwh      numeric(14, 2) not null,
    amount           numeric(18, 2) not null,
    direction        varchar(8)     not null check (direction in ('CREDIT', 'DEBIT')),
    settled_at       timestamptz    not null,
    simulated        boolean        not null default true,
    constraint ux_settlement unique (org_id, competence, submarket)
);
create index ix_settlement_org_competence on settlement (org_id, competence);

-- Reconciliation -----------------------------------------------------------------------------
create table provider_statement (
    id          uuid primary key,
    org_id      uuid        not null,
    period_from date        not null,
    period_to   date        not null,
    source      varchar(16) not null,
    imported_by varchar(128) not null,
    imported_at timestamptz not null default now()
);

create table provider_statement_line (
    id                 bigserial primary key,
    statement_id       uuid           not null references provider_statement (id),
    provider_reference varchar(64)    not null,
    amount             numeric(18, 2) not null,
    paid_at            timestamptz    not null
);
create index ix_statement_line_statement on provider_statement_line (statement_id);

create table reconciliation_item (
    id                 bigserial primary key,
    statement_id       uuid           not null references provider_statement (id),
    org_id             uuid           not null,
    result             varchar(24)    not null check (result in ('MATCHED', 'MISSING_IN_LEDGER', 'MISSING_AT_PROVIDER', 'AMOUNT_MISMATCH')),
    provider_reference varchar(64)    not null,
    payment_id         uuid,
    ledger_amount      numeric(18, 2),
    provider_amount    numeric(18, 2)
);
create index ix_reconciliation_item_statement on reconciliation_item (statement_id, result);

-- Integration: outbox, inbox, idempotency ----------------------------------------------------
create table outbox_event (
    id             uuid primary key,
    org_id         uuid         not null,
    topic          varchar(128) not null,
    event_key      varchar(64)  not null,
    envelope       text         not null,
    correlation_id varchar(128) not null,
    created_at     timestamptz  not null default now(),
    published_at   timestamptz,
    attempts       integer      not null default 0,
    next_attempt_at timestamptz not null default now(),
    last_error     text
);
create index ix_outbox_pending on outbox_event (next_attempt_at) where published_at is null;

create table processed_events (
    event_id     uuid primary key,
    topic        varchar(128) not null,
    processed_at timestamptz  not null default now()
);

create table idempotency_key (
    org_id          uuid         not null,
    idem_key        varchar(128) not null,
    request_hash    char(64)     not null,
    method          varchar(8)   not null,
    path            text         not null,
    state           varchar(12)  not null check (state in ('IN_PROGRESS', 'COMPLETED')),
    response_status integer,
    response_body   text,
    content_type    varchar(128),
    created_at      timestamptz  not null default now(),
    primary key (org_id, idem_key)
);

-- Audit trail (append-only) ------------------------------------------------------------------
create table audit_log (
    id             bigserial primary key,
    org_id         uuid         not null,
    actor          varchar(128) not null,
    action         varchar(64)  not null,
    entity_type    varchar(32)  not null,
    entity_id      varchar(64)  not null,
    before_hash    char(64),
    after_hash     char(64),
    correlation_id varchar(128),
    details        text,
    occurred_at    timestamptz  not null default now()
);
create index ix_audit_log_org on audit_log (org_id, occurred_at desc);
create index ix_audit_log_entity on audit_log (org_id, entity_type, entity_id);

create function audit_reject_mutation() returns trigger language plpgsql as $$
begin
    raise exception 'audit_log is append-only (%)', tg_op using errcode = 'P0001';
end;
$$;
create trigger trg_audit_log_immutable before update or delete on audit_log
    for each row execute function audit_reject_mutation();
create trigger trg_audit_log_no_truncate before truncate on audit_log
    for each statement execute function audit_reject_mutation();
