# Technical presentation (20 minutes, 10 slides)

Speaker notes for a walkthrough. Synthetic portfolio project; no production use.

## 1. Problem

A fictitious energy trader in Brazil's free market (ACL) buys from generators and sells to corporate
consumers. Its back office spans CRM, contract approval, monthly measurement, invoicing, payments,
reconciliation and accounting. EnergyFlow models that flow end to end with synthetic data.

## 2. Bounded contexts

| Context | Stack | Owns |
|---|---|---|
| Commercial | NestJS 12, Prisma 7, Redis | leads, pipeline, customers, growth metrics, CX |
| Energy trading | Java 21, Spring Boot 4.2 | contracts, four-eyes approval, measurements, exposure, margin |
| Financial | Kotlin 2.4, Spring Boot 4.2 | billing, invoices, payments, reconciliation, ledger |
| Intelligence | NestJS 12 | read-only assistant over the other APIs |

One Postgres database per context; no cross-database reads (ADR 0001).

## 3. Lead-to-cash as a choreographed saga

`commercial.opportunity.won` → trading creates a contract → approval → `energy.contract.activated` →
financial builds the billing schedule → `energy.consumption.measured` → invoice →
PSP webhook → `financial.payment.confirmed` → commercial timeline and health score (ADR 0003).
Measured hop latencies (e2e run 20261205-005659, p50): won → contract 849 ms, activated → schedule
241 ms, measured → invoice 477 ms, payment → commercial 260 ms.

## 4. Reliable messaging

Transactional outbox + relay with `FOR UPDATE SKIP LOCKED`; idempotent consumers via
`processed_events` in the same transaction; exponential backoff then `<topic>.dlq`; JSON envelope with
`eventId`, `orgId`, `correlationId`, `schemaVersion` (ADR 0002, `packages/event-contracts`).

## 5. Money and the ledger

`BigDecimal`/`Prisma.Decimal`, strings in JSON, HALF_EVEN. Immutable double-entry ledger; corrections
are reversals (ADR 0004). Seed: 44,328 journal entries, 0 unbalanced (target was ~50k; not padded).

## 6. Security and tenancy

Keycloak OIDC, JWKS validation, audience `energyflow-api`; `org_id` only from the token; cross-tenant
access returns 404; role matrix enforced in each backend (`docs/architecture/security.md`); four-eyes
contract approval; `Idempotency-Key` on financial writes; HMAC-signed PSP webhooks.

## 7. Testing strategy

| Layer | What runs |
|---|---|
| Unit + Testcontainers integration | financial 37 + 28, trading 71 + 15, commercial 81, intelligence 128 |
| Contract | 8 event schemas validated against examples |
| End to end | 6 scenarios / 58 steps across all services, including a financial-service outage |
| UI | Playwright over 22 routes in light and dark mode, axe WCAG 2.1 AA |
| Load | k6 suite, see slide 8 |

Bugs the e2e suite found that unit tests could not: invoicing with default terms when a measurement
beat the contract terms; trading audit timestamps frozen at the reference date; gateway IPv6 502s.

## 8. Performance

k6 read mix (17 endpoints) on one laptop where everything shares 8 vCPUs
(`docs/benchmarks/FINAL_RESULTS.md`):

| 300 req/s target | Achieved | Errors | p95 |
|---|---|---|---|
| Baseline | 15.6 req/s | 14.2% | 61.9 s |
| Final | 267.6 req/s | 0% | 6.05 s |

Clean up to 150 req/s in both configurations (p95 25–34 ms); the 300 req/s latency target is still
missed. The causes were not slow queries (4 ms in isolation) but: a per-user, per-endpoint rate limit
hit by a three-user load generator, the commercial service's single Node event loop, and an
overcommitted VM. Fixes: Node cluster workers, memory limits, 10% trace sampling. Two of my own fixes
regressed first — a 1 GB limit flipped the JVMs to Serial GC, then OOM-killed them — and both failed
runs are kept in the repo. The benchmark also found a real gateway bug: Nginx kept stale upstream IPs
after containers were recreated.

## 9. Operations

Prometheus/Grafana, Jaeger via OpenTelemetry, JSON logs with correlation ids, runbooks in
`docs/runbooks`, resilience drills in `tests/resilience`: writes kept succeeding with Kafka down (outbox
drained 3.4 s after it returned), services answered 1–10 s after a Postgres restart, a poison message
reached the DLQ in 8 s, and a financial backup/restore round-trip matched row for row — while showing
that restoring one context leaves others ahead of it (`docs/benchmarks/RESILIENCE.md`). Kubernetes
manifests (Kustomize, HPA, PDB, NetworkPolicies) render; Terraform for AWS validates but was never
applied.

## 10. What I learned / next

- An end-to-end suite pays for itself in an event-driven system.
- Benchmarks on a laptop mostly measure the laptop unless every component's resources are pinned.
- Next: Postgres RLS, CDC instead of polling relays, event-driven cache invalidation for dashboards.
