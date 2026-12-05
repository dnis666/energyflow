-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "OpportunityStage" AS ENUM ('NEW_LEAD', 'QUALIFIED_LEAD', 'CONTACT_ESTABLISHED', 'PROPOSAL', 'NEGOTIATION', 'CONTRACT_SIGNED', 'LOST');

-- CreateEnum
CREATE TYPE "LeadStatus" AS ENUM ('NEW', 'QUALIFIED', 'DISQUALIFIED', 'CONVERTED');

-- CreateTable
CREATE TABLE "organizations" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "cnpj" TEXT,
    "timezone" TEXT NOT NULL DEFAULT 'America/Sao_Paulo',
    "data_retention_days" INTEGER NOT NULL DEFAULT 1825,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users_projection" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "username" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "roles" TEXT[],
    "source" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "users_projection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_reps" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "sales_reps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customers" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "legal_name" TEXT NOT NULL,
    "trade_name" TEXT,
    "cnpj" TEXT NOT NULL,
    "segment" TEXT NOT NULL,
    "size" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "submarket" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "credit_limit_brl" DECIMAL(16,2),
    "risk_rating" TEXT,
    "account_manager_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "churned_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "customers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contacts" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "role" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "primary" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "consumer_units" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "distributor" TEXT NOT NULL,
    "submarket" TEXT NOT NULL,
    "voltage_class" TEXT NOT NULL,
    "contracted_demand_kw" INTEGER NOT NULL,

    CONSTRAINT "consumer_units_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contracts_projection" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "customer_id" UUID,
    "counterparty_name" TEXT NOT NULL,
    "submarket" TEXT NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "term_months" INTEGER,
    "monthly_volume_mwh" DECIMAL(14,3) NOT NULL,
    "price_brl_mwh" DECIMAL(12,2) NOT NULL,
    "status" TEXT NOT NULL,
    "renewal_of_id" UUID,
    "opportunity_id" UUID,
    "activated_at" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "contracts_projection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leads" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "company_name" TEXT NOT NULL,
    "cnpj" TEXT,
    "contact_name" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "source" TEXT NOT NULL,
    "segment" TEXT,
    "submarket" TEXT,
    "state" TEXT,
    "estimated_monthly_mwh" DECIMAL(14,3),
    "current_distributor_bill_brl" DECIMAL(16,2),
    "status" "LeadStatus" NOT NULL DEFAULT 'NEW',
    "score" INTEGER,
    "owner_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "qualified_at" TIMESTAMPTZ(3),
    "disqualified_at" TIMESTAMPTZ(3),
    "disqualified_reason" TEXT,
    "converted_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "leads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "opportunities" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "lead_id" UUID,
    "customer_id" UUID,
    "contract_id" UUID,
    "title" TEXT NOT NULL,
    "stage" "OpportunityStage" NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "monthly_volume_mwh" DECIMAL(14,3),
    "proposed_price_brl_mwh" DECIMAL(12,2),
    "term_months" INTEGER,
    "start_date" DATE,
    "estimated_value_brl" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "owner_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "closed_at" TIMESTAMPTZ(3),
    "lost_reason" TEXT,
    "is_renewal" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "opportunities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "opportunity_stage_history" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "opportunity_id" UUID NOT NULL,
    "from_stage" "OpportunityStage",
    "to_stage" "OpportunityStage" NOT NULL,
    "changed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "changed_by" UUID,
    "reason" TEXT,

    CONSTRAINT "opportunity_stage_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "activities" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "description" TEXT,
    "opportunity_id" UUID,
    "customer_id" UUID,
    "lead_id" UUID,
    "owner_id" UUID NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "completed" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "activities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "timeline_events" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "category" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "reference_id" TEXT,
    "data" JSONB,
    "source_event_id" UUID,

    CONSTRAINT "timeline_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoices_projection" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "contract_id" UUID,
    "number" TEXT,
    "competence" TEXT NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "paid_amount" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "issue_date" DATE NOT NULL,
    "due_date" DATE NOT NULL,
    "status" TEXT NOT NULL,
    "paid_late" BOOLEAN NOT NULL DEFAULT false,
    "last_paid_at" TIMESTAMPTZ(3),
    "days_overdue" INTEGER,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "invoices_projection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "financial_snapshots" (
    "customer_id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "open_amount" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "overdue_amount" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "overdue_invoice_count" INTEGER NOT NULL DEFAULT 0,
    "invoice_count" INTEGER NOT NULL DEFAULT 0,
    "late_payment_count" INTEGER NOT NULL DEFAULT 0,
    "on_time_payment_count" INTEGER NOT NULL DEFAULT 0,
    "failed_payment_count" INTEGER NOT NULL DEFAULT 0,
    "last_payment_at" TIMESTAMPTZ(3),
    "last_failed_payment_at" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "financial_snapshots_pkey" PRIMARY KEY ("customer_id")
);

-- CreateTable
CREATE TABLE "support_tickets" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "subject" TEXT NOT NULL,
    "description" TEXT,
    "category" TEXT NOT NULL,
    "priority" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "sla_hours" INTEGER NOT NULL,
    "assignee_id" UUID,
    "opened_at" TIMESTAMPTZ(3) NOT NULL,
    "resolved_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "support_tickets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "satisfaction_surveys" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "score" INTEGER NOT NULL,
    "comment" TEXT,
    "answered_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "satisfaction_surveys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "onboardings" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "contract_id" UUID,
    "status" TEXT NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL,
    "completed_at" TIMESTAMPTZ(3),

    CONSTRAINT "onboardings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "onboarding_steps" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "onboarding_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "completed_at" TIMESTAMPTZ(3),
    "completed_by" UUID,

    CONSTRAINT "onboarding_steps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "marketing_spend" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "competence" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,

    CONSTRAINT "marketing_spend_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox_events" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "aggregate_type" TEXT NOT NULL,
    "aggregate_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "envelope" JSONB NOT NULL,
    "headers" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_at" TIMESTAMPTZ(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "processed_events" (
    "event_id" UUID NOT NULL,
    "topic" TEXT NOT NULL,
    "processed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "processed_events_pkey" PRIMARY KEY ("event_id")
);

-- CreateTable
CREATE TABLE "personal_data_access_log" (
    "id" UUID NOT NULL,
    "org_id" UUID NOT NULL,
    "user_id" TEXT NOT NULL,
    "username" TEXT,
    "resource_type" TEXT NOT NULL,
    "resource_id" TEXT NOT NULL,
    "fields" TEXT[],
    "correlation_id" TEXT,
    "accessed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "personal_data_access_log_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "users_projection_org_id_idx" ON "users_projection"("org_id");

-- CreateIndex
CREATE INDEX "sales_reps_org_id_idx" ON "sales_reps"("org_id");

-- CreateIndex
CREATE INDEX "customers_org_id_status_idx" ON "customers"("org_id", "status");

-- CreateIndex
CREATE INDEX "customers_org_id_cnpj_idx" ON "customers"("org_id", "cnpj");

-- CreateIndex
CREATE INDEX "customers_org_id_segment_size_submarket_state_idx" ON "customers"("org_id", "segment", "size", "submarket", "state");

-- CreateIndex
CREATE INDEX "contacts_org_id_customer_id_idx" ON "contacts"("org_id", "customer_id");

-- CreateIndex
CREATE INDEX "consumer_units_org_id_customer_id_idx" ON "consumer_units"("org_id", "customer_id");

-- CreateIndex
CREATE INDEX "contracts_projection_org_id_customer_id_idx" ON "contracts_projection"("org_id", "customer_id");

-- CreateIndex
CREATE INDEX "contracts_projection_org_id_status_end_date_idx" ON "contracts_projection"("org_id", "status", "end_date");

-- CreateIndex
CREATE INDEX "leads_org_id_status_idx" ON "leads"("org_id", "status");

-- CreateIndex
CREATE INDEX "leads_org_id_owner_id_idx" ON "leads"("org_id", "owner_id");

-- CreateIndex
CREATE INDEX "leads_org_id_created_at_idx" ON "leads"("org_id", "created_at");

-- CreateIndex
CREATE INDEX "opportunities_org_id_stage_position_idx" ON "opportunities"("org_id", "stage", "position");

-- CreateIndex
CREATE INDEX "opportunities_org_id_owner_id_idx" ON "opportunities"("org_id", "owner_id");

-- CreateIndex
CREATE INDEX "opportunities_org_id_customer_id_idx" ON "opportunities"("org_id", "customer_id");

-- CreateIndex
CREATE INDEX "opportunity_stage_history_org_id_opportunity_id_changed_at_idx" ON "opportunity_stage_history"("org_id", "opportunity_id", "changed_at");

-- CreateIndex
CREATE INDEX "opportunity_stage_history_org_id_to_stage_changed_at_idx" ON "opportunity_stage_history"("org_id", "to_stage", "changed_at");

-- CreateIndex
CREATE INDEX "activities_org_id_customer_id_occurred_at_idx" ON "activities"("org_id", "customer_id", "occurred_at");

-- CreateIndex
CREATE INDEX "activities_org_id_opportunity_id_idx" ON "activities"("org_id", "opportunity_id");

-- CreateIndex
CREATE INDEX "activities_org_id_lead_id_idx" ON "activities"("org_id", "lead_id");

-- CreateIndex
CREATE INDEX "timeline_events_org_id_customer_id_occurred_at_idx" ON "timeline_events"("org_id", "customer_id", "occurred_at");

-- CreateIndex
CREATE INDEX "invoices_projection_org_id_customer_id_idx" ON "invoices_projection"("org_id", "customer_id");

-- CreateIndex
CREATE INDEX "invoices_projection_org_id_competence_idx" ON "invoices_projection"("org_id", "competence");

-- CreateIndex
CREATE INDEX "financial_snapshots_org_id_idx" ON "financial_snapshots"("org_id");

-- CreateIndex
CREATE INDEX "support_tickets_org_id_status_idx" ON "support_tickets"("org_id", "status");

-- CreateIndex
CREATE INDEX "support_tickets_org_id_customer_id_idx" ON "support_tickets"("org_id", "customer_id");

-- CreateIndex
CREATE INDEX "satisfaction_surveys_org_id_customer_id_answered_at_idx" ON "satisfaction_surveys"("org_id", "customer_id", "answered_at");

-- CreateIndex
CREATE INDEX "onboardings_org_id_customer_id_idx" ON "onboardings"("org_id", "customer_id");

-- CreateIndex
CREATE INDEX "onboardings_org_id_status_idx" ON "onboardings"("org_id", "status");

-- CreateIndex
CREATE INDEX "onboarding_steps_org_id_idx" ON "onboarding_steps"("org_id");

-- CreateIndex
CREATE UNIQUE INDEX "onboarding_steps_onboarding_id_code_key" ON "onboarding_steps"("onboarding_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "marketing_spend_org_id_competence_channel_key" ON "marketing_spend"("org_id", "competence", "channel");

-- CreateIndex
CREATE INDEX "outbox_events_sent_at_created_at_idx" ON "outbox_events"("sent_at", "created_at");

-- CreateIndex
CREATE INDEX "personal_data_access_log_org_id_accessed_at_idx" ON "personal_data_access_log"("org_id", "accessed_at");

-- AddForeignKey
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consumer_units" ADD CONSTRAINT "consumer_units_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "opportunity_stage_history" ADD CONSTRAINT "opportunity_stage_history_opportunity_id_fkey" FOREIGN KEY ("opportunity_id") REFERENCES "opportunities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "onboarding_steps" ADD CONSTRAINT "onboarding_steps_onboarding_id_fkey" FOREIGN KEY ("onboarding_id") REFERENCES "onboardings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

