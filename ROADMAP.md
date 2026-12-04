# Roadmap

Phases follow the implementation strategy. A phase is "done" only when its tests pass and
`IMPLEMENTATION_STATUS.md` records the evidence.

| Phase | Scope | State |
|---|---|---|
| 1. Foundations | repo, compose, auth, databases, contracts, design system | infra done; design system in progress |
| 2. Financial core | ledger, billing, invoices, payments, reconciliation, integrity tests | in progress |
| 3. Energy trading | contracts, consumption, pricing, profitability, integration | in progress |
| 4. Commercial | CRM, Inside Sales, Growth, CX | in progress |
| 5. Intelligence | AI assistant, explanations, anomaly detection, evaluation | in progress |
| 6. Hardening | security tests, observability, resilience drills, benchmarks, CI | pending |
| 7. Portfolio | docs, screenshots, case study, interview prep, verified resume bullets | pending |

## Deliberately out of scope (candidates for later)

- Postgres Row-Level Security as defence in depth for tenant isolation.
- CDC (Debezium) instead of polling outbox relays.
- Taxes (ICMS, PIS/COFINS), NF-e issuance, real CCEE/SCDE integration, real PSP.
- Seasonalization/modulation of contracted volumes; financial guarantees.
- Cross-region backups and disaster recovery on AWS.
- Deployment to AWS: Terraform is validated but intentionally not applied (decision 2026-12-04: local only for now).
