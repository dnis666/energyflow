# Case study: EnergyFlow

An independent portfolio project with synthetic data. It is not used in production, has no real
customers and is not integrated with CCEE, distributors, banks or tax systems. Every number below links
to the document or run that produced it.

## The problem

A fictitious trader in Brazil's free energy market buys from generators and sells to corporate
consumers. Its back office runs a long chain: a lead becomes an opportunity, a won opportunity becomes
a supply contract that needs two approvers, monthly measurements turn into invoices, payments arrive
through a PSP, and every step has to reach the ledger. In many companies these steps live in separate
tools reconciled by hand. The aim was to model that chain end to end as separate services and find
out what breaks when they talk to each other.

## What I built

| Context | Stack | Owns |
|---|---|---|
| Commercial | NestJS 12, Prisma 7, Redis | leads, pipeline, customers, growth metrics, customer health |
| Energy trading | Java 21, Spring Boot 4.2 | contracts, four-eyes approval, measurements, exposure, margin |
| Financial | Kotlin 2.4, Spring Boot 4.2 | billing schedules, invoices, payments, reconciliation, ledger |
| Intelligence | NestJS 12 | read-only assistant over the other services' APIs |

An Angular 22 console sits in front, behind an Nginx gateway. Keycloak issues the tokens. Each context
has its own Postgres database, and Kafka carries the events between them.
Docker Compose runs everything locally. Kubernetes manifests render and the AWS Terraform validates,
but neither was deployed.

## Decisions that shaped it

- **Database per context, events between them** (ADR 0001, 0002). Each producer writes its state change
  and an outbox row in one transaction, and a relay publishes the row. Each consumer records the event id
  in `processed_events` in the same transaction as its side effect, so a redelivered event does nothing.
  Retries back off, then the event goes to a dead-letter topic.
- **Choreography, not an orchestrator** (ADR 0003). Each step has one owner and one trigger. This makes
  the flow harder to see, so the end-to-end suite measures every hop.
- **An immutable double-entry ledger** (ADR 0004). Corrections are reversing entries. Money is always
  decimal: `BigDecimal` on the JVM, `Prisma.Decimal` in Node, strings in JSON.
- **The tenant comes only from the token** (ADR 0005). Every query is scoped by the token's `org_id`,
  and another tenant's resource returns 404. Every service has automated cross-tenant tests.

## How I know it works

| Evidence | Result | Source |
|---|---|---|
| Unit + Testcontainers integration tests | financial 37 + 28, trading 71 + 15, commercial 81, intelligence 128; all pass | commands in `README.md` › Verification |
| End-to-end suite across all services | 6 scenarios, 58 steps, 0 failures, including duplicate deliveries, a failed payment, a financial-service outage, tenant isolation and role rules | `tests/e2e`, run 20261205-005659 |
| Ledger integrity on the seed | 44,328 journal entries, 0 unbalanced | `services/financial-service/README.md` |
| UI | 22 routes in light and dark mode with no console or HTTP errors; axe WCAG 2.1 AA reports 0 violations | Playwright, `apps/web` |
| Assistant evaluation | 10/12 (83.3%) on a held-out set never used for tuning | `services/intelligence-service` |

The end-to-end suite found three bugs that the per-service tests missed:
- the financial service invoiced with default terms when a measurement arrived before the contract
  terms (`0fc8d47`);
- trading wrote the dataset's reference date as the audit timestamp (`c10b010`);
- the gateway returned 502s over IPv6 (`d0d273e`).

## Load testing: what I measured and what I got wrong

I ran k6 against the full stack on one laptop. The load generator and all the services share the same
8 vCPUs, so these results are a lower bound for this machine, not a capacity claim
(`docs/benchmarks/`).

| Read mix, 300 req/s target | Achieved | Errors | p95 |
|---|---|---|---|
| Baseline | 15.6 req/s | 14.23% | 61.9 s |
| Final | 267.6 req/s | 0.00% | 6.05 s |

Below the saturation point, both configurations ran with 0% errors at 50, 100 and 150 req/s. At
150 req/s the final configuration had p95 24.8 ms and p99 68.4 ms, against 34.4 ms and 143 ms before.
The p95 target of 300 ms at 300 req/s is **still missed**, and I have no valid measurement between 150 and 300 req/s: three later attempts ran on a degraded VM and are recorded as invalid.

What the investigation showed:

- **Slow queries were not the cause.** The heaviest statement ran in 4.3 ms under `EXPLAIN ANALYZE` on
  an idle database and averaged 77 ms under load: the time went to CPU contention, not to the plan.
- **The rate limit counts per user and per endpoint.** A load generator with three users tripped it.
  The limit stays at 600/min by default and is raised only for load tests.
- **The commercial service was bound to one event loop.** On its own it peaked at 74 req/s. I added
  Node cluster workers with aggregated Prometheus metrics.
- **Two of my own fixes broke things first.**
  - Capping the JVMs at 1 GB made them switch to Serial GC.
  - After I pinned G1, a 75% heap in 1 GB got them OOM-killed.

  Both failed runs are kept in the repo with an explanation.
- **A control run settled where the gain came from.** It used the new images with the old settings and
  behaved like the baseline, so the improvement came from configuration, not code.
- **The benchmark also found a real gateway bug.** Nginx kept a recreated container's old IP. I fixed it
  with runtime DNS re-resolution (`43f7698`).

## Failure drills

From `docs/benchmarks/RESILIENCE.md`, one run each, on the same laptop:

| Drill | Result |
|---|---|
| Kafka unavailable | 5 payments accepted (201) while the broker was down; the outbox drained 3.4 s after it returned |
| Postgres restart | Services answered again 0.8–1.1 s after the restart (an earlier run: 10.1–10.5 s) |
| Malformed event | Reached the dead-letter topic in 8.0 s; consumer lag back to 0 |
| Financial backup and restore | Backup 3.0 s, restore 2.6 s, ready 6.8 s later; row counts match and the ledger nets to 0.00 |

The drills found two problems:
- The restore script failed after a Postgres extension was added. It is fixed.
- Restoring one context leaves the others ahead of it. Commercial kept a payment that the restored
  financial database no longer had. This is documented as a limitation in
  `docs/operations/backup-restore.md`, not solved.

## What I would do differently or next

- Pin every component's resources from the first benchmark. On a shared laptop, an unpinned run mostly
  measures the laptop.
- Add Postgres row-level security as a second tenant barrier, and use CDC instead of polling relays.
- Add cross-context reconciliation after a restore, so a gap like the payment above is detected
  automatically.
- Deploy to AWS only after an explicit budget decision. The Terraform has never been applied.
