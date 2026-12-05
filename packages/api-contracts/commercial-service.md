# commercial-service API (summary)

Base URL: `http://localhost:8083/api/v1/commercial` (via gateway: `http://localhost:8080/api/v1/commercial`).
Full schema: `commercial-service.openapi.json` (same folder) or live `GET /api/v1/commercial/openapi.json`.

## Conventions

- Auth: `Authorization: Bearer <Keycloak access token>` (realm `energyflow`, audience `energyflow-api`).
  Tenant = token `org_id`; user = `sub`. Other-tenant ids answer **404**.
- Money/energy: **decimal strings** (`"245.50"`, `"120.000"`). Ratios: decimal strings 0–1 (`"0.2500"`);
  fields ending in `Pct` are numbers 0–100. Dates `YYYY-MM-DD`; timestamps ISO-8601 UTC.
- Pagination: `?page=0&size=20&sort=field,asc|desc` (size ≤ 100) →
  `{ items: T[], page, size, total }`.
- Errors: RFC 7807 `application/problem+json`:
  `{ type, title, status, detail, instance, correlationId, errors?: [{field, message}], ...extensions }`.
  400 validation, 401 token, 403 role, 404 missing/foreign, 409 conflict, 422 business rule, 429 rate limit.
- Headers: send/receive `X-Correlation-Id`; growth/CX lists return `X-Cache: HIT|MISS`.
- Optimistic concurrency: mutable resources expose `version`; send it back on PATCH/move.
  Mismatch → 409 `{ type: ".../version-conflict", currentVersion }`.

Roles: ADMIN, EXECUTIVE, SALES_MANAGER, SALES_REPRESENTATIVE, CUSTOMER_SUCCESS, AUDITOR,
FINANCIAL_ANALYST, ENERGY_TRADER. SALES_REPRESENTATIVE sees only own leads/opportunities/activities.
E-mail/phone are masked (`personalDataMasked: true`) for EXECUTIVE, AUDITOR, FINANCIAL_ANALYST, ENERGY_TRADER.

Enums:
- Stage: `NEW_LEAD | QUALIFIED_LEAD | CONTACT_ESTABLISHED | PROPOSAL | NEGOTIATION | CONTRACT_SIGNED | LOST`
- Lead status: `NEW | QUALIFIED | DISQUALIFIED | CONVERTED`; source: `INBOUND | OUTBOUND | INDICACAO | EVENTO | PARCEIRO`
- Segment: `INDUSTRIA | AGRO | VAREJO | SAUDE | SERVICOS | NAO_INFORMADO`; submarket: `SE | S | NE | N`

## Pipeline / Kanban

| Method | Path | Roles | Notes |
|---|---|---|---|
| GET | `/pipeline/board?ownerId&limitPerStage=50&q` | pipeline readers | `{ columns: [{ stage, probabilityPct, count, totalValueBrl, weightedValueBrl, hasMore, cards: Opportunity[] }], totals: { openCount, openValueBrl, weightedOpenValueBrl }, generatedAt }` |
| GET | `/pipeline/conversion?from&to` | pipeline readers | `{ from, to, opportunities, won, lost, open, stages: [{ stage, reached, conversionToNextPct, averageDaysInStage }] … }` |
| GET | `/opportunities?stage&ownerId&customerId&q&page&size&sort` | pipeline readers | Page<Opportunity> |
| GET | `/opportunities/{id}` | pipeline readers | Opportunity + `history[]` |
| GET | `/opportunities/{id}/history` | pipeline readers | `[{ id, fromStage, toStage, changedAt, changedBy, changedByName, reason, daysInPreviousStage }]` |
| POST | `/opportunities` | ADMIN, SALES_MANAGER, SALES_REPRESENTATIVE | `{ title, leadId?, customerId?, stage?: NEW_LEAD\|QUALIFIED_LEAD, ownerId?, monthlyVolumeMwh?, proposedPriceBrlMwh?, termMonths?, startDate? }` → 201 Opportunity |
| PATCH | `/opportunities/{id}` | same | `{ version, title?, customerId?, monthlyVolumeMwh?, proposedPriceBrlMwh?, termMonths?, startDate? }` |
| POST | `/opportunities/{id}/move` | same | `{ toStage, position, version, lostReason?, proposal?: { monthlyVolumeMwh, proposedPriceBrlMwh, termMonths, startDate } }` → 200 Opportunity. 409 concurrent/stale, 422 invalid transition |
| POST | `/opportunities/{id}/reassign` | ADMIN, SALES_MANAGER | `{ ownerId }` |

Opportunity: `{ id, title, stage, position, probabilityPct, leadId, customerId, contractId, companyName, ownerId, ownerName, monthlyVolumeMwh, proposedPriceBrlMwh, termMonths, startDate, estimatedValueBrl, weightedValueBrl, isRenewal, lostReason, createdAt, updatedAt, closedAt, daysInStage, version }`

Move rules: same stage = reorder; forward only one open stage at a time; back to any earlier open
stage; `LOST` from any open stage with `lostReason` (≥3 chars); `CONTRACT_SIGNED` only from
PROPOSAL/NEGOTIATION with volume, price, term and startDate (stored or in `proposal`) and a
customer or a lead with CNPJ; leaving CONTRACT_SIGNED/LOST only for SALES_MANAGER/ADMIN.

## CRM

| Method | Path | Notes |
|---|---|---|
| GET | `/leads?status&ownerId&source&segment&submarket&q` | Page<Lead> |
| GET/PATCH | `/leads/{id}` | PATCH `{ version, ...CreateLead fields }` |
| POST | `/leads` | `{ companyName, cnpj? (00.000.000/0000-00), contactName?, email?, phone?, source, segment?, submarket?, state?, estimatedMonthlyMwh?, currentDistributorBillBrl?, ownerId? }` → 201 |
| POST | `/leads/{id}/qualify` · `/leads/{id}/disqualify` · `/leads/{id}/reassign` | qualify `{ version, createOpportunity?=true }` → `{ lead, opportunityId }` (only NEW leads); disqualify `{ version, reason }`; reassign `{ ownerId }` (manager) |
| GET | `/customers?segment&companySize&submarket&state&status&accountManagerId&q` | Page<Customer> |
| GET | `/customers/{id}` | Customer + contacts, consumer units, financial snapshot, active contracts |
| POST/PATCH | `/customers`, `/customers/{id}` | create `{ legalName, tradeName?, cnpj, segment, size, state, submarket, status?, accountManagerId? }`; PATCH needs `version` |
| POST | `/customers/{id}/reassign` | `{ ownerId }` (manager) |
| GET | `/customers/segmentation` | counts/revenue by segment, size, submarket, state |
| GET/POST/PATCH | `/customers/{id}/contacts[/{contactId}]` | contacts (personal data masking applies) |
| GET | `/customers/{id}/contracts` | contracts projection (from energy-trading events) |
| GET | `/customers/{id}/timeline?page&size` | merged activities, financial events, tickets, surveys |
| GET/POST | `/activities?customerId&leadId&opportunityId&ownerId&type` | POST `{ type, subject, description?, customerId?, leadId?, opportunityId?, occurredAt?, completed? }` |
| GET | `/sales-reps` | `[{ id, name, email, role, active }]` |

Lead: `{ id, companyName, cnpj, contactName, email, phone, personalDataMasked, source, segment, submarket, state, estimatedMonthlyMwh, currentDistributorBillBrl, status, score, ownerId, ownerName, createdAt, updatedAt, qualifiedAt, disqualifiedAt, … , version }`

## Growth (ADMIN, EXECUTIVE, SALES_MANAGER, CUSTOMER_SUCCESS, AUDITOR)

| Method | Path | Notes |
|---|---|---|
| GET | `/growth/metrics?from&to` | default: last 12 full months. `{ period, referenceDate, leadConversion, winRate, salesCycle, pipeline, cac, churn, ltv, revenueRetention, revenueForecast }` — formulas in `services/commercial-service/docs/METRICS.md` |
| GET | `/growth/revenue-forecast?months=6` (1–24) | `{ referenceDate, months: [{ competence, recurringBrl, pipelineWeightedBrl, totalBrl }], totalBrl, assumptions }` |

## Customer Experience

| Method | Path | Notes |
|---|---|---|
| GET | `/cx/health-scores?band&page&size&sort=score,asc` | `{ items: [{ customerId, legalName, accountManagerId, score, band, components[] }], page, size, total, summary: { HEALTHY, ATTENTION, AT_RISK } }` |
| GET | `/customers/{id}/health` | `{ customerId, legalName, score, band, components[{ name, weight, score, detail }], churnRisk }` |
| GET | `/cx/churn-risk?level&page&size` | `{ items: [{ customerId, legalName, accountManagerId, riskScore, level, healthScore, factors[{ code, weight, explanation }] }], … }` |
| GET | `/cx/renewals?withinDays=120` | `[{ contractId, code, customerId, legalName, accountManagerId, endDate, daysToExpire, monthlyVolumeMwh, priceBrlMwh, monthlyRevenueBrl, renewalOpportunityId, renewalStage }]` |
| POST | `/cx/renewals/{contractId}/opportunity` | creates renewal opportunity → `{ opportunityId, stage, ownerId, startDate }` |
| GET/POST | `/cx/tickets?status&priority&sla&customerId` | POST `{ customerId, subject, description?, category, priority, assigneeId? }`; ticket includes `slaDueAt`, `slaStatus` |
| PATCH | `/cx/tickets/{id}` | `{ version, status?, priority?, assigneeId? }` |
| GET | `/cx/tickets/sla-summary` | counts by SLA status and priority |
| GET/POST | `/cx/surveys?customerId&type` | POST `{ customerId, type: NPS\|CSAT, score 0–10, comment?, answeredAt? }` |
| GET | `/cx/satisfaction?from&to` | `{ nps: { responses, promoters, passives, detractors, score }, csat: { responses, averageScore, satisfiedPct } … }` |
| GET/POST | `/cx/onboardings?status&customerId`, `/cx/onboardings/{id}` | POST `{ customerId, contractId? }` |
| PATCH | `/cx/onboardings/{id}/steps/{code}` | `{ status: PENDING\|IN_PROGRESS\|DONE\|SKIPPED }`; steps DOCUMENTACAO, ANALISE_DE_CREDITO, MIGRACAO_ACL, MODELAGEM_CCEE, ATIVACAO |

CX reads: ADMIN, EXECUTIVE, SALES_MANAGER, SALES_REPRESENTATIVE, CUSTOMER_SUCCESS, AUDITOR. CX writes: ADMIN, CUSTOMER_SUCCESS.

## Admin

| Method | Path | Roles |
|---|---|---|
| GET/PATCH | `/admin/organization` | read ADMIN, AUDITOR, EXECUTIVE; PATCH ADMIN |
| GET | `/admin/users` | ADMIN, AUDITOR, EXECUTIVE |
| GET | `/admin/personal-data-access-log?page&size` | ADMIN, AUDITOR |

## Events

Published: `commercial.opportunity.won.v1` (key = opportunityId; envelope `{ eventId, eventType, schemaVersion, occurredAt, orgId, correlationId, producer, payload }`).
Consumed: `energy.contract.activated.v1`, `financial.invoice.issued.v1`, `financial.payment.confirmed.v1`, `financial.payment.failed.v1`, `financial.invoice.overdue.v1`.
