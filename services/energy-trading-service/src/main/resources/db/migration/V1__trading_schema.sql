-- Counterparties -------------------------------------------------------------
CREATE TABLE customers (
    id          UUID PRIMARY KEY,
    org_id      UUID         NOT NULL,
    legal_name  VARCHAR(200) NOT NULL,
    trade_name  VARCHAR(200),
    cnpj        VARCHAR(18)  NOT NULL,
    segment     VARCHAR(40)  NOT NULL,
    submarket   VARCHAR(2)   NOT NULL,
    status      VARCHAR(20)  NOT NULL DEFAULT 'ACTIVE',
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX ix_customers_org_name ON customers (org_id, legal_name);

CREATE TABLE suppliers (
    id            UUID PRIMARY KEY,
    org_id        UUID         NOT NULL,
    name          VARCHAR(200) NOT NULL,
    cnpj          VARCHAR(18)  NOT NULL,
    energy_source VARCHAR(30)  NOT NULL,
    submarket     VARCHAR(2)   NOT NULL,
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX ix_suppliers_org_name ON suppliers (org_id, name);

CREATE TABLE consumer_units (
    id                   UUID PRIMARY KEY,
    org_id               UUID        NOT NULL,
    customer_id          UUID        NOT NULL REFERENCES customers (id),
    code                 VARCHAR(40) NOT NULL,
    distributor          VARCHAR(80) NOT NULL,
    submarket            VARCHAR(2)  NOT NULL,
    voltage_class        VARCHAR(10) NOT NULL,
    contracted_demand_kw INTEGER     NOT NULL,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_consumer_units_code UNIQUE (org_id, code)
);
CREATE INDEX ix_consumer_units_customer ON consumer_units (org_id, customer_id);

-- Contracts -----------------------------------------------------------------
CREATE SEQUENCE contract_code_seq START WITH 100001;

CREATE TABLE contracts (
    id                    UUID PRIMARY KEY,
    org_id                UUID          NOT NULL,
    code                  VARCHAR(30)   NOT NULL,
    type                  VARCHAR(10)   NOT NULL CHECK (type IN ('SALE', 'PURCHASE')),
    customer_id           UUID REFERENCES customers (id),
    supplier_id           UUID REFERENCES suppliers (id),
    counterparty_name     VARCHAR(200)  NOT NULL,
    counterparty_document VARCHAR(18),
    submarket             VARCHAR(2)    NOT NULL,
    energy_source         VARCHAR(30)   NOT NULL,
    start_date            DATE          NOT NULL,
    end_date              DATE          NOT NULL,
    term_months           INTEGER       NOT NULL,
    monthly_volume_mwh    NUMERIC(14, 3) NOT NULL,
    price_brl_mwh         NUMERIC(12, 2) NOT NULL,
    flexibility_pct       NUMERIC(5, 2) NOT NULL,
    price_index           VARCHAR(10)   NOT NULL,
    adjustment_month      INTEGER       NOT NULL,
    billing_day           INTEGER       NOT NULL,
    payment_term_days     INTEGER       NOT NULL,
    status                VARCHAR(20)   NOT NULL,
    renewal_of_id         UUID REFERENCES contracts (id),
    origin_opportunity_id UUID,
    current_revision      INTEGER       NOT NULL DEFAULT 1,
    last_adjusted_year    INTEGER,
    created_by            VARCHAR(80)   NOT NULL,
    submitted_by          VARCHAR(80),
    approved_by           VARCHAR(80),
    approved_at           TIMESTAMPTZ,
    activated_at          TIMESTAMPTZ,
    terminated_at         TIMESTAMPTZ,
    termination_reason    VARCHAR(500),
    version               BIGINT        NOT NULL DEFAULT 0,
    created_at            TIMESTAMPTZ   NOT NULL DEFAULT now(),
    updated_at            TIMESTAMPTZ   NOT NULL DEFAULT now(),
    CONSTRAINT uq_contracts_code UNIQUE (org_id, code),
    CONSTRAINT ck_contracts_counterparty CHECK ((type = 'SALE' AND customer_id IS NOT NULL) OR (type = 'PURCHASE' AND supplier_id IS NOT NULL)),
    CONSTRAINT ck_contracts_period CHECK (end_date >= start_date)
);
CREATE UNIQUE INDEX uq_contracts_origin_opportunity ON contracts (org_id, origin_opportunity_id) WHERE origin_opportunity_id IS NOT NULL;
CREATE INDEX ix_contracts_org_status ON contracts (org_id, status);
CREATE INDEX ix_contracts_org_type_period ON contracts (org_id, type, start_date, end_date) INCLUDE (submarket, monthly_volume_mwh, price_brl_mwh, status);
CREATE INDEX ix_contracts_org_end ON contracts (org_id, end_date) WHERE status = 'ACTIVE';
CREATE INDEX ix_contracts_customer ON contracts (org_id, customer_id);
CREATE INDEX ix_contracts_supplier ON contracts (org_id, supplier_id);
CREATE INDEX ix_contracts_pending_activation ON contracts (start_date) WHERE status = 'APPROVED';

CREATE TABLE contract_revisions (
    id                 UUID PRIMARY KEY,
    org_id             UUID           NOT NULL,
    contract_id        UUID           NOT NULL REFERENCES contracts (id),
    revision_no        INTEGER        NOT NULL,
    kind               VARCHAR(20)    NOT NULL,
    monthly_volume_mwh NUMERIC(14, 3) NOT NULL,
    price_brl_mwh      NUMERIC(12, 2) NOT NULL,
    flexibility_pct    NUMERIC(5, 2)  NOT NULL,
    start_date         DATE           NOT NULL,
    end_date           DATE           NOT NULL,
    term_months        INTEGER        NOT NULL,
    effective_from     DATE           NOT NULL,
    reason             VARCHAR(500),
    created_by         VARCHAR(80)    NOT NULL,
    created_at         TIMESTAMPTZ    NOT NULL DEFAULT now(),
    CONSTRAINT uq_contract_revisions UNIQUE (contract_id, revision_no)
);
CREATE INDEX ix_contract_revisions_org ON contract_revisions (org_id, contract_id);

CREATE TABLE contract_audit_log (
    id             BIGSERIAL PRIMARY KEY,
    org_id         UUID         NOT NULL,
    contract_id    UUID         NOT NULL REFERENCES contracts (id),
    action         VARCHAR(40)  NOT NULL,
    from_status    VARCHAR(20),
    to_status      VARCHAR(20),
    actor          VARCHAR(80)  NOT NULL,
    detail         VARCHAR(1000),
    correlation_id VARCHAR(100),
    occurred_at    TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX ix_contract_audit_contract ON contract_audit_log (org_id, contract_id, occurred_at);

-- Consumption ---------------------------------------------------------------
CREATE TABLE consumption_measurements (
    id                UUID PRIMARY KEY,
    org_id            UUID           NOT NULL,
    contract_id       UUID           NOT NULL REFERENCES contracts (id),
    customer_id       UUID           NOT NULL REFERENCES customers (id),
    consumer_unit_id  UUID REFERENCES consumer_units (id),
    competence        DATE           NOT NULL,
    consumed_mwh      NUMERIC(14, 3) NOT NULL,
    contracted_mwh    NUMERIC(14, 3) NOT NULL,
    min_mwh           NUMERIC(14, 3) NOT NULL,
    max_mwh           NUMERIC(14, 3) NOT NULL,
    billable_mwh      NUMERIC(14, 3) NOT NULL,
    deviation_mwh     NUMERIC(14, 3) NOT NULL,
    outside_band_mwh  NUMERIC(14, 3) NOT NULL,
    price_brl_mwh     NUMERIC(12, 2) NOT NULL,
    submarket         VARCHAR(2)     NOT NULL,
    source            VARCHAR(30)    NOT NULL,
    synthetic_anomaly BOOLEAN        NOT NULL DEFAULT FALSE,
    created_by        VARCHAR(80)    NOT NULL,
    created_at        TIMESTAMPTZ    NOT NULL DEFAULT now(),
    CONSTRAINT uq_measurement_contract_competence UNIQUE (contract_id, competence),
    CONSTRAINT ck_measurement_competence CHECK (EXTRACT(DAY FROM competence) = 1)
);
CREATE INDEX ix_measurements_org_competence ON consumption_measurements (org_id, competence)
    INCLUDE (contract_id, submarket, billable_mwh, consumed_mwh, contracted_mwh, price_brl_mwh, outside_band_mwh);
CREATE INDEX ix_measurements_org_customer ON consumption_measurements (org_id, customer_id, competence);

-- Market (simulated; not tenant-specific) -----------------------------------
CREATE TABLE pld_prices (
    submarket     VARCHAR(2)     NOT NULL,
    competence    DATE           NOT NULL,
    price_brl_mwh NUMERIC(12, 2) NOT NULL,
    simulated     BOOLEAN        NOT NULL DEFAULT TRUE,
    PRIMARY KEY (submarket, competence)
);

CREATE TABLE ipca_index (
    competence  DATE PRIMARY KEY,
    monthly_pct NUMERIC(6, 4) NOT NULL,
    simulated   BOOLEAN       NOT NULL DEFAULT TRUE
);

CREATE TABLE settlements (
    id               UUID PRIMARY KEY,
    org_id           UUID           NOT NULL,
    competence       DATE           NOT NULL,
    submarket        VARCHAR(2)     NOT NULL,
    purchased_mwh    NUMERIC(14, 3) NOT NULL,
    sold_mwh         NUMERIC(14, 3) NOT NULL,
    net_position_mwh NUMERIC(14, 3) NOT NULL,
    pld_brl_mwh      NUMERIC(12, 2) NOT NULL,
    amount_brl       NUMERIC(16, 2) NOT NULL,
    direction        VARCHAR(6)     NOT NULL,
    settled_at       TIMESTAMPTZ    NOT NULL,
    CONSTRAINT uq_settlements UNIQUE (org_id, competence, submarket)
);

-- Messaging -----------------------------------------------------------------
CREATE TABLE outbox_events (
    id             UUID PRIMARY KEY,
    org_id         UUID         NOT NULL,
    aggregate_type VARCHAR(40)  NOT NULL,
    aggregate_id   UUID         NOT NULL,
    event_type     VARCHAR(80)  NOT NULL,
    topic          VARCHAR(120) NOT NULL,
    envelope       TEXT         NOT NULL,
    correlation_id VARCHAR(100),
    created_at     TIMESTAMPTZ  NOT NULL DEFAULT now(),
    published_at   TIMESTAMPTZ,
    attempts       INTEGER      NOT NULL DEFAULT 0,
    last_error     VARCHAR(1000)
);
CREATE INDEX ix_outbox_pending ON outbox_events (created_at) WHERE published_at IS NULL;

CREATE TABLE processed_events (
    event_id     UUID PRIMARY KEY,
    topic        VARCHAR(120) NOT NULL,
    processed_at TIMESTAMPTZ  NOT NULL DEFAULT now()
);
