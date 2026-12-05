# Roadmap

Phases follow the implementation strategy. A phase is "done" only when its tests pass and the
evidence is recorded (test suites, `tests/e2e`, `docs/benchmarks`).

| Phase | Scope | State |
|---|---|---|
| 1. Foundations | repo, compose, auth, databases, contracts, design system | done |
| 2. Financial core | ledger, billing, invoices, payments, reconciliation, integrity tests | done |
| 3. Energy trading | contracts, consumption, pricing, profitability, integration | done |
| 4. Commercial | CRM, Inside Sales, Growth, CX | done |
| 5. Intelligence | AI assistant, explanations, anomaly detection, evaluation | done |
| 6. Hardening | security tests, observability, resilience drills, benchmarks, CI | done except CI: the workflow is written but never executed (no remote); latency target at 300 req/s missed |
| 7. Portfolio | docs, screenshots, case study, interview prep, verified resume bullets | done (screenshots in `apps/web/e2e/screenshots`) |

## Deliberately out of scope (candidates for later)

- Postgres Row-Level Security as defence in depth for tenant isolation.
- CDC (Debezium) instead of polling outbox relays.
- Taxes (ICMS, PIS/COFINS), NF-e issuance, real CCEE/SCDE integration, real PSP.
- Seasonalization/modulation of contracted volumes; financial guarantees.
- Cross-region backups and disaster recovery on AWS.
- Deployment to AWS: Terraform is validated but intentionally not applied (decision 2026-12-04: local only for now).
