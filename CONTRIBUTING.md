# Contributing to EnergyFlow

Read this file, `PROJECT_CONTEXT.md` and `IMPLEMENTATION_STATUS.md` before changing anything.
Update `IMPLEMENTATION_STATUS.md` whenever a meaningful piece of work lands.

## Ground rules

- Independent portfolio project with **synthetic data only**. Never claim official CCEE integration, regulatory compliance, banking capability, production usage or results that were not measured.
- Never fabricate benchmark numbers, coverage or test results. Record failures and unmet targets too.
- No secrets in git. Demo credentials live only in `infrastructure/keycloak/energyflow-realm.json` and `.env.example` and are documented as local-only test values.
- Conventional commits (`feat(financial): ...`, `fix(web): ...`). No redundant comments.
- UI language: Brazilian Portuguese. Code, identifiers, commit messages and technical docs: English (business docs may be pt-BR).
- Money: never floating point. JVM → `BigDecimal` (scale 2, `RoundingMode.HALF_EVEN` unless a rule documents otherwise). Node → `Prisma.Decimal` / decimal.js. JSON → **string** decimals (`"1234.56"`). Energy: MWh with 3 decimals as string (`"512.345"`), kWh where explicitly named.

## Ports (host)

| Component | Port |
|---|---|
| API gateway (Nginx) | 8080 |
| financial-service (Kotlin) | 8081 |
| energy-trading-service (Java) | 8082 |
| commercial-service (NestJS) | 8083 |
| intelligence-service (NestJS) | 8084 |
| Angular dev server | 4300 |
| Keycloak | 8180 |
| PostgreSQL | 55460 |
| Redis | 56380 |
| Kafka (external listener) | 59092 (internal `kafka:9092`) |
| Prometheus / Grafana / Jaeger UI | 9091 / 3301 / 16687 |
| OTLP collector gRPC / HTTP | 54317 / 54318 |

## Databases (one per bounded context, same Postgres instance locally)

| Service | Database | User / password (local only) |
|---|---|---|
| financial | `energyflow_financial` | `financial` / `financial_local` |
| trading | `energyflow_trading` | `trading` / `trading_local` |
| commercial | `energyflow_commercial` | `commercial` / `commercial_local` |
| intelligence | `energyflow_intelligence` | `intelligence` / `intelligence_local` |

A service must never read another service's database. Cross-context data arrives through Kafka events or authorized HTTP APIs.

## API conventions

- Base paths: `/api/v1/financial/**`, `/api/v1/energy/**`, `/api/v1/commercial/**`, `/api/v1/intelligence/**`. The gateway routes by prefix, services serve the full path.
- Errors: RFC 7807 `application/problem+json` with `type`, `title`, `status`, `detail`, `instance`, optional `errors[]`.
- Pagination: `?page=0&size=20&sort=field,desc` → `{ "items": [...], "page": 0, "size": 20, "total": 123 }`.
- Mutating financial endpoints require an `Idempotency-Key` header; replays return the original response.
- `X-Correlation-Id` is accepted or generated, echoed in the response and logged (JSON logs) and propagated to Kafka headers.
- OpenAPI exposed at `/api/v1/<context>/openapi.json` (Spring: springdoc; Nest: @nestjs/swagger). Copies are exported to `packages/api-contracts/`.
- Health: Spring `/actuator/health/{liveness,readiness}`, metrics `/actuator/prometheus`. Nest `/health`, `/health/ready`, metrics `/metrics`.

## Security

- Keycloak realm `energyflow`. Tokens always carry issuer `http://localhost:8180/realms/energyflow` (Keycloak runs with a fixed hostname). Services validate signature via JWKS (`OIDC_JWKS_URI`, default `http://localhost:8180/realms/energyflow/protocol/openid-connect/certs`) and check issuer (`OIDC_ISSUER`) and audience `energyflow-api`.
- Claims: `org_id` (tenant UUID, required), `realm_access.roles`, `sub`, `preferred_username`, `name`.
- Roles: `ADMIN`, `EXECUTIVE`, `FINANCIAL_ANALYST`, `ENERGY_TRADER`, `SALES_MANAGER`, `SALES_REPRESENTATIVE`, `CUSTOMER_SUCCESS`, `AUDITOR`.
- **Every query is scoped by `org_id` from the token, never from the request body or path.** Accessing another tenant's resource returns 404 (not 403) to avoid existence leaks. Each service has automated cross-tenant tests.
- Authorization is enforced in the backend. Role matrix lives in `docs/architecture/security.md`.
- Demo users (password `energyflow-demo`, local only): `admin`, `executivo`, `financeiro`, `trader`, `gerente.vendas`, `vendedor`, `cs`, `auditor` (org Aurora) and `admin.vertice`, `financeiro.vertice` (org Vértice). Client `energyflow-web` (public, PKCE, direct access grants enabled for local tests/benchmarks only).

## Events (Kafka)

Envelope (JSON, UTF-8), key = aggregate id:

```json
{ "eventId": "uuid", "eventType": "energy.contract.activated", "schemaVersion": 1,
  "occurredAt": "2026-12-04T10:00:00Z", "orgId": "uuid", "correlationId": "string",
  "producer": "energy-trading-service", "payload": { } }
```

- Topic name = `<eventType>.v<major>`; dead-letter topic = `<topic>.dlq`.
- Producers use a **transactional outbox** table written in the same DB transaction as the state change; a relay publishes and marks rows sent.
- Consumers are **idempotent**: `processed_events(event_id PK, processed_at)` inserted in the same transaction as the side effect. Retries with exponential backoff, then DLQ.
- Schema evolution: additive changes keep the major version; consumers ignore unknown fields. Breaking change → new `.v2` topic, dual publish during migration.
- Authoritative schemas: `packages/event-contracts/` (JSON Schema + `asyncapi.yaml`).

## Seed data

`node scripts/seed/generate.mjs <full|dev|test>` writes deterministic JSON into `data/seed/<profile>/` (gitignored). Each service has its own loader that reads only the files for the data it owns (env `SEED_DIR`, `SEED_PROFILE`), idempotently. The reference "today" of the dataset is `2026-12-04`.

## Verification before claiming done

- JVM services: `./mvnw -q verify` (unit + Testcontainers integration tests) passes.
- Node services (Node 24 via `.nvmrc`; Prisma 7 does not support Node 23): `npm run lint && npm run build && npm test` pass.
- Web: `npm run build` and Playwright smoke tests pass.
- Update `IMPLEMENTATION_STATUS.md` with what was actually verified, including what failed.
