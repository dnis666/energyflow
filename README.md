# EnergyFlow

Commercial and financial operations platform for a fictitious energy commercialization company in
the Brazilian free energy market (ACL): from lead to contract, monthly measurement, invoice,
payment, reconciliation and the double-entry ledger.

> Independent portfolio project. All data is synthetic and generated deterministically; there is no
> real customer data. There is no official CCEE integration and no integration with distributors,
> banks or payment providers, no regulatory or tax compliance, and the system has never been deployed
> to production.

## What is in the repository

| Path | Stack | Responsibility |
|---|---|---|
| `services/financial-service` | Kotlin 2.4, Spring Boot 4.2, Java 21 | Billing, invoices, payments (simulated PSP + signed webhooks), reconciliation, immutable double-entry ledger, cash flow |
| `services/energy-trading-service` | Java 21, Spring Boot 4.2 | Contract lifecycle with four-eyes approval, consumption, pricing, exposure, profitability |
| `services/commercial-service` | NestJS 12, Prisma 7, Redis | CRM, inside-sales pipeline, growth metrics, customer experience |
| `services/intelligence-service` | NestJS 12, Prisma 7 | Read-only assistant over the other services' APIs, guardrails, cost controls, evaluation |
| `services/api-gateway` | Nginx | Prefix routing, rate limits, correlation ids, security headers |
| `apps/web` | Angular 22 (Signals, Material, ECharts) | pt-BR console for all contexts |
| `packages/event-contracts` | AsyncAPI 3 + JSON Schema | Kafka event envelope and payloads |
| `packages/api-contracts` | OpenAPI | Exported service contracts |
| `infrastructure/` | Docker Compose, Keycloak, Prometheus, Grafana, Jaeger, Kubernetes (Kustomize), Terraform (AWS reference, never applied) | Local runtime and deployment references |
| `tests/` | Node e2e harness, k6, contract validation | Cross-service scenarios and benchmarks |

Architecture: one database per bounded context, transactional outbox and idempotent consumers on
Kafka, a choreographed lead-to-cash saga, tenant isolation from the token's `org_id`, OIDC with
Keycloak. See [ARCHITECTURE.md](ARCHITECTURE.md) and the decision records in [docs/adr](docs/adr).

## Running locally

Requirements: Docker Desktop, JDK 21, Node 24, about 8 GB of free memory.

```bash
docker compose up -d                      # Postgres, Redis, Kafka, Keycloak, observability
node scripts/seed/generate.mjs full       # deterministic synthetic dataset into data/seed/full
```

Start each service as described in its README (each one loads its own part of the seed), then the
gateway for host processes:

```bash
docker compose --profile host up -d gateway-host
```

Or build and run everything in containers:

```bash
docker compose -f docker-compose.yml -f docker-compose.apps.yml up -d --build
```

| URL | What |
|---|---|
| http://localhost:4300 | Web console (dev server) |
| http://localhost:8080 | API gateway |
| http://localhost:8180 | Keycloak (realm `energyflow`) |
| http://localhost:3301 | Grafana |
| http://localhost:16687 | Jaeger |

Demo users exist only in the local realm file, all with the local-only password `energyflow-demo`:
`admin`, `executivo`, `financeiro`, `trader`, `gerente.vendas`, `vendedor`, `cs`, `auditor`
(organization Aurora) and `admin.vertice`, `financeiro.vertice` (organization Vértice).

## Verification

What has been run, with results and known gaps, is summarized in the
[case study](docs/portfolio/PORTFOLIO_CASE_STUDY.md) and [docs/benchmarks](docs/benchmarks).
Conventions for contributing are in [CONTRIBUTING.md](CONTRIBUTING.md); planned work in
[ROADMAP.md](ROADMAP.md).

```bash
(cd services/financial-service && ./mvnw verify)
(cd services/energy-trading-service && ./mvnw verify)
(cd services/commercial-service && npm run lint && npm run build && npm test)
(cd services/intelligence-service && npm run lint && npm run build && npm test)
(cd apps/web && npm run build && npm run lint && npm run e2e)
node tests/contracts/validate-events.mjs
(cd tests/e2e && npm test)               # needs the full stack running
tests/performance/suite.sh <label>       # k6 benchmarks, see docs/benchmarks
tests/resilience/drills.sh               # failure and backup/restore drills
```

Measured results: [load tests](docs/benchmarks/FINAL_RESULTS.md) and
[failure drills](docs/benchmarks/RESILIENCE.md), both on one laptop. A summary of the project and what
it taught me is in [docs/portfolio/PORTFOLIO_CASE_STUDY.md](docs/portfolio/PORTFOLIO_CASE_STUDY.md).
