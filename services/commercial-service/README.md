# commercial-service

NestJS service for EnergyFlow's commercial domain (synthetic data, Brazilian free energy market):
CRM (leads, customers, contacts, activities, timeline), Inside Sales Kanban (opportunities and
stage moves), Growth metrics, Customer Experience (health score, churn risk, renewals, tickets/SLA,
NPS/CSAT, onboarding) and platform admin (organization, users, LGPD access log).

- Port **8083**, base path **`/api/v1/commercial`**; `/health`, `/health/ready`, `/metrics` at the root.
- OpenAPI: `GET /api/v1/commercial/openapi.json`, Swagger UI at `/api/v1/commercial/docs`;
  exported copy in `packages/api-contracts/commercial-service.openapi.json`, endpoint summary in
  `packages/api-contracts/commercial-service.md`.
- Metric formulas, assumptions and limitations: [`docs/METRICS.md`](docs/METRICS.md).

## Stack

Node **24.14.0** (`.nvmrc`; Prisma 7 refuses Node 23), NestJS 12.6 (ESM), TypeScript ~6.0,
Prisma 7.10 with `@prisma/adapter-pg`, PostgreSQL 17, Redis 7.4 (ioredis), Kafka (kafkajs),
jose (JWT/JWKS), nestjs-pino, prom-client, OpenTelemetry (OTLP/HTTP), Jest 30 + Testcontainers.

TypeScript is pinned to ~6.0 on purpose: TS 7 is not yet supported by ts-jest (`<7`),
typescript-eslint (`<6.1`), `@nestjs/swagger` (`^5.5 || ^6`) and Nest CLI (bundles ~6.0.2).

## Running locally

```bash
nvm use                      # Node 24.14.0
npm ci
cp .env.example .env         # defaults point at the local docker-compose infra
npm run build                # prisma generate + nest build
npm run migrate:deploy       # applies prisma/migrations
npm run seed -- --profile=full   # or --profile=small / --dir=<seed dir>; idempotent (skipDuplicates)
npm start                    # node --import ./dist/tracing.js dist/main.js
```

Seed files are read from `data/seed/<profile>` at the repository root (override with `--dir` or
`SEED_DIR`). Set `REFERENCE_DATE=YYYY-MM-DD` to pin "today" to the seed's reference date.

Docker: `docker build -t energyflow/commercial-service services/commercial-service` (runtime
target). Migrations + seed as a one-shot job: `--target migrate` (see comments in the Dockerfile).

## Tests

```bash
npm run lint && npm run build && npm test   # unit + integration (Docker required)
npm run test:unit                           # pure logic, no Docker
npm run test:int                            # Testcontainers: postgres:17.6-alpine, redis:7.4.12, apache/kafka:4.4.0
npm run test:cov
```

Integration tests start the app in-process with a local JWKS (tokens signed in the test) and cover:
stage move → outbox → event on Kafka (correlation id propagated), duplicate consumed event
processed once, poison message → DLQ, cross-tenant read/update → 404, representative cannot see
another representative's opportunity, concurrent moves of the same card (one 200, one 409), stale
version 409, invalid transitions 422, LGPD masking + access log, growth cache HIT/MISS and invalidation.

## Design notes

- **Tenant isolation**: a Prisma client extension injects `org_id` into every query
  (`src/prisma/tenant-extension.ts`); the org comes only from the token's `org_id`. Records from
  another tenant are indistinguishable from missing ones (404).
- **Identity**: `sub` (UUID, required) is the user id; it matches `sales_reps.id` in the seed.
  Roles come from `realm_access.roles`.
- **RBAC**: `src/auth/permissions.ts`. Sales representatives are owner-scoped (leads, opportunities,
  activities). Personal data (e-mail/phone) is masked for EXECUTIVE, AUDITOR, FINANCIAL_ANALYST and
  ENERGY_TRADER; unmasked reads of personal data are written to `personal_data_access_log`.
- **Kanban moves**: Redis lock per card + optimistic `version` → 409 (`concurrent-modification` or
  `version-conflict` with `currentVersion`); transition rules in `src/pipeline/transitions.ts` → 422.
  Win (CONTRACT_SIGNED) links/creates the customer, converts the lead and writes
  `commercial.opportunity.won` to the transactional outbox.
- **Outbox relay**: polls `outbox_events` with `FOR UPDATE SKIP LOCKED`, publishes with an
  idempotent producer, headers `x-correlation-id`, `event-type`, `event-id`, `traceparent`.
- **Consumers** (group `commercial-service`): `energy.contract.activated.v1`,
  `financial.invoice.issued.v1`, `financial.payment.confirmed.v1`, `financial.payment.failed.v1`,
  `financial.invoice.overdue.v1`. Idempotent via `processed_events` in the same transaction;
  retries with exponential backoff, then `<topic>.dlq`.
- **Errors**: RFC 7807 `application/problem+json` with `correlationId`; validation errors list
  `errors[{field, message}]`. Every response carries `X-Correlation-Id`.
- **Rate limiting**: per user (fallback IP) and per endpoint, Redis-backed, `RATE_LIMIT_PER_MINUTE` (default 600).
- **Observability**: pino JSON logs with correlation id, Prometheus `/metrics`
  (`http_server_request_duration_seconds`, `commercial_cache_requests_total`,
  `commercial_outbox_published_total`, `commercial_events_consumed_total`,
  `commercial_pipeline_stage_moves_total`, default process metrics), OTel traces to
  `OTEL_EXPORTER_OTLP_ENDPOINT` (disable with `OTEL_SDK_DISABLED=true`).
- **Graceful shutdown**: Nest shutdown hooks stop the consumer, the outbox timer, Kafka producer,
  Redis and Prisma on SIGTERM.
- **Cluster workers**: `CLUSTER_WORKERS` (default 1) forks that many processes sharing the port, so one
  container can use several cores; a worker that dies is restarted. `/metrics` returns the sum across
  workers (prom-client `AggregatorRegistry` over IPC). The outbox relay (`SKIP LOCKED`), Kafka consumer
  group and Redis-backed rate limiting and cache are safe with several workers. Docker Compose runs 3;
  Kubernetes keeps 1 per pod and scales with replicas.

## Configuration

See `.env.example`. Main variables: `PORT`, `DATABASE_URL`, `REDIS_URL`, `KAFKA_BROKERS`,
`KAFKA_ENABLED`, `OIDC_ISSUER`, `OIDC_JWKS_URI`, `OIDC_AUDIENCE`, `CORS_ORIGINS`,
`RATE_LIMIT_PER_MINUTE`, `CLUSTER_WORKERS`, `DB_POOL_MAX` (per worker, default 20), `GROWTH_CACHE_TTL_SECONDS`, `GROSS_MARGIN_PCT`, `REFERENCE_DATE`,
`OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_TRACES_SAMPLER`/`OTEL_TRACES_SAMPLER_ARG`, `LOG_LEVEL`.
