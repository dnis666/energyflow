# Architecture

Detailed documents live in `docs/architecture/`; decisions in `docs/adr/`.

## Context (C4 level 1)

```mermaid
C4Context
  title EnergyFlow — system context
  Person(staff, "Commercializer staff", "Executives, finance, traders, sales, customer success, auditors")
  System(ef, "EnergyFlow", "Energy trading, billing, financial operations, CRM, growth and CX")
  System_Ext(idp, "Keycloak", "OIDC identity provider")
  System_Ext(psp, "Payment provider (simulated)", "PIX/boleto charges and signed webhooks")
  System_Ext(llm, "LLM provider (optional)", "OpenAI-compatible API; deterministic local fallback")
  System_Ext(market, "Market data (simulated)", "PLD, IPCA, settlement results")
  Rel(staff, ef, "Uses", "HTTPS")
  Rel(ef, idp, "Validates tokens", "OIDC/JWKS")
  Rel(ef, psp, "Creates charges / receives webhooks")
  Rel(ef, llm, "Summaries and tool-calling", "HTTPS")
  Rel(market, ef, "Seeded reference prices")
```

## Containers (C4 level 2)

```mermaid
flowchart LR
  subgraph Client
    WEB[Angular SPA<br/>apps/web]
  end
  GW[Nginx gateway<br/>rate limits, headers, routing]
  KC[(Keycloak)]
  subgraph Services
    FIN[financial-service<br/>Kotlin · Spring Boot]
    TRD[energy-trading-service<br/>Java · Spring Boot]
    COM[commercial-service<br/>NestJS · Prisma]
    INT[intelligence-service<br/>NestJS · LLM gateway]
  end
  subgraph Data
    PGF[(energyflow_financial)]
    PGT[(energyflow_trading)]
    PGC[(energyflow_commercial)]
    PGI[(energyflow_intelligence)]
    R[(Redis)]
  end
  K{{Kafka}}
  WEB -->|OIDC PKCE| KC
  WEB -->|Bearer JWT| GW
  GW --> FIN & TRD & COM & INT
  FIN --- PGF
  TRD --- PGT
  COM --- PGC
  COM --- R
  INT --- PGI
  INT -->|user's JWT, read APIs| FIN & TRD & COM
  FIN <-->|outbox / idempotent consumers| K
  TRD <--> K
  COM <--> K
```

## Bounded contexts and ownership

| Context | Owns | Publishes | Consumes |
|---|---|---|---|
| Commercial (NestJS) | leads, customers (master), contacts, opportunities, activities, tickets, surveys, onboarding, org settings | `commercial.opportunity.won.v1` | contract activated, invoice issued/overdue, payment confirmed/failed |
| Energy trading (Java) | contracts & amendments, consumer units, consumption, PLD, portfolio/exposure | `energy.contract.activated.v1`, `energy.contract.terminated.v1`, `energy.consumption.measured.v1` | opportunity won |
| Financial (Kotlin) | ledger, invoices, billing schedule, AR/AP, payments, reconciliation, cash flow, credit exposure, financial audit | `financial.invoice.issued.v1`, `financial.payment.confirmed.v1`, `financial.payment.failed.v1`, `financial.invoice.overdue.v1` | contract activated/terminated, consumption measured |
| Intelligence (NestJS) | conversations, AI usage/cost ledger, evaluation runs | — | reads other contexts through their APIs with the caller's token |

Customer master data originates in commercial; trading and financial keep **projections**
(id, name, CNPJ, submarket / credit data) fed by events and by the seed loader.

## Lead-to-cash sequence

```mermaid
sequenceDiagram
  autonumber
  actor Rep as Sales rep
  actor Trader as Energy trader
  actor Exec as Executive
  participant COM as commercial-service
  participant K as Kafka
  participant TRD as energy-trading-service
  participant FIN as financial-service
  participant PSP as Payment provider (sim)

  Rep->>COM: qualify lead, create opportunity
  Rep->>COM: move card PROPOSAL → NEGOTIATION → CONTRACT_SIGNED
  COM->>COM: tx: update stage + outbox row
  COM-->>K: commercial.opportunity.won.v1
  K-->>TRD: consume (processed_events dedupe)
  TRD->>TRD: create SALE contract PENDING_APPROVAL
  Trader->>TRD: review terms (four-eyes: creator ≠ approver)
  Exec->>TRD: approve (value above threshold)
  TRD->>TRD: tx: ACTIVE + outbox row
  TRD-->>K: energy.contract.activated.v1
  K-->>FIN: create billing schedule (one entry per competence)
  K-->>COM: customer timeline + onboarding
  Trader->>TRD: close monthly measurement
  TRD-->>K: energy.consumption.measured.v1 (billable = clamp to flex band)
  K-->>FIN: issue invoice, post DR Receivable / CR Revenue
  FIN-->>K: financial.invoice.issued.v1
  FIN->>PSP: create PIX/boleto charge (Idempotency-Key)
  PSP-->>FIN: signed webhook payment.confirmed (may be duplicated)
  FIN->>FIN: tx: payment + DR Bank / CR Receivable + fee entry (dedupe by provider ref)
  FIN-->>K: financial.payment.confirmed.v1
  K-->>COM: health score / timeline
  FIN->>PSP: fetch statement
  FIN->>FIN: reconciliation (matched / missing / amount mismatch)
```

## Cross-cutting patterns (and why)

| Pattern | Where | Reason |
|---|---|---|
| Transactional outbox | all producers | state change and event publication must not diverge (no dual write) |
| Idempotent consumers (`processed_events`) | all consumers | Kafka is at-least-once; duplicates must not double-bill |
| Choreographed saga | lead → contract → billing → payment | each step is owned by one context; compensation is explicit (contract terminated cancels schedule, invoice cancellation posts reversal) — an orchestrator would add a coordination service with no business owner |
| Double-entry ledger, immutable | financial | auditability; corrections by reversal only |
| Idempotency keys | financial writes, PSP webhooks | safe client retries, duplicate webhooks |
| Optimistic locking | invoices, opportunities | concurrent payments / card moves |
| Redis cache + locks | commercial | expensive growth aggregates; concurrent Kanban moves |
| Retry with backoff + DLQ | all consumers | transient failures vs poison messages |
| Tenant scoping from token | all services | `org_id` never trusted from the request |

See `docs/adr/` for the trade-offs, including what was deliberately left out.
