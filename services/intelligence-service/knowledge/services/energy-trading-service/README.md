# energy-trading-service

Energy trading bounded context of EnergyFlow (Brazilian free market, ACL). It handles counterparties, the purchase and sale contract lifecycle with four-eyes approval, consumption measurement against flexibility bands, simulated market data (PLD, IPCA), and portfolio analytics.

**All data is synthetic.** PLD and IPCA are simulated, not CCEE or IBGE figures, and every response that depends on them says so (`pldSimulated`, `simulated`, `simulatedIndex`).

| | |
|---|---|
| Stack | Java 21, Spring Boot 4.2.0 (webmvc, data-jpa, security oauth2 resource server, kafka, actuator, opentelemetry), Hibernate 7, Flyway, PostgreSQL 17, Kafka 4, springdoc 3.2, resilience4j 2.4 |
| Port / base path | `8082` / `/api/v1/energy` |
| Database | `energyflow_trading` (user `trading`), Flyway migrations in `src/main/resources/db/migration` |
| OpenAPI | `GET /api/v1/energy/openapi.json`, Swagger UI at `/api/v1/energy/swagger-ui.html`, exported copy in `packages/api-contracts/energy-trading-service.openapi.json` |
| Ops | `/actuator/health/{liveness,readiness}`, `/actuator/prometheus`, OTLP traces, ECS JSON logs |

## Run

Prerequisite: the infrastructure from the root `docker-compose.yml` is up (postgres, kafka, keycloak, otel-collector).

```bash
cd services/energy-trading-service
export JAVA_HOME=/path/to/jdk-21

./mvnw spring-boot:run                                   # empty database, migrations only
SEED_ENABLED=true SEED_PROFILE=full REFERENCE_DATE=2026-12-04 ./mvnw spring-boot:run   # load data/seed/full

./mvnw verify        # unit tests (surefire, *Test) + integration tests (failsafe, *IT; Testcontainers, needs Docker)
                     # JaCoCo report: target/site/jacoco/index.html
docker build -t energyflow/energy-trading-service .      # multi-stage, runs as non-root user "app"
```

| Variable | Default |
|---|---|
| `DB_URL` / `DB_USER` / `DB_PASSWORD` | `jdbc:postgresql://localhost:55460/energyflow_trading?reWriteBatchedInserts=true` / `trading` / `trading_local` |
| `KAFKA_BOOTSTRAP_SERVERS` | `localhost:59092` |
| `OIDC_ISSUER` | `http://localhost:8180/realms/energyflow` (must equal the `iss` of the tokens) |
| `OIDC_JWKS_URI` | `http://localhost:8180/realms/energyflow/protocol/openid-connect/certs` |
| `OTLP_TRACES_ENDPOINT` | `http://localhost:54318/v1/traces` (`TRACING_ENABLED=false` disables export) |
| `SEED_ENABLED` / `SEED_DIR` / `SEED_PROFILE` | `false` / `../../data/seed` / `dev` |
| `REFERENCE_DATE` | Empty = the current date in `America/Sao_Paulo`. Pinning `2026-12-04` fixes the *business date* ("today" for activation, expiry, IPCA, closed months and dashboard windows) to match the synthetic dataset. Timestamps (`createdAt`, `approvedAt`, audit `occurredAt`, event `occurredAt`, outbox) always come from the real UTC clock, so they stay ordered |
| `LOG_FORMAT` | `ecs` (Spring Boot structured format: `ecs`, `logstash` or `gelf`) |

### Seed

`SeedLoader` reads `<SEED_DIR>/<SEED_PROFILE>/*.json`, the output of `scripts/seed`. It loads these tables with JDBC batch inserts and `ON CONFLICT`, so it is idempotent:
- PLD prices
- customers (organisations)
- suppliers
- consumer units
- contracts with their original revision
- consumption measurements, with the flexibility band computed on load
- settlements

Seeded rows have `created_by = 'seed'`. The seed writes nothing to the outbox, so loading it publishes no events.

Measured on the local machine (Apple Silicon, infra in Docker):

| Run | Time | Rows |
|---|---|---|
| `full` profile, fresh database | 1176 ms | pld 148, customers 500, suppliers 40, consumer units 946, contracts 1013, consumption 11319, settlements 914 |
| Reload on a populated database | 0.7 to 2.7 s | inserts nothing new |

## Security and tenancy

The service expects a JWT from Keycloak with:
- `iss` equal to `OIDC_ISSUER`
- `aud` containing `energyflow-api`
- a UUID `org_id` claim
- roles in `realm_access.roles`

The actor recorded in the audit log is `sub`, falling back to `preferred_username` when the token has no `sub`.

Every query and command is scoped by the token's `org_id`. A resource that belongs to another organisation returns **404**, never 403.

| Operation | Roles |
|---|---|
| Every `GET`, plus `POST /market/scenarios` (a read-only simulation) | ADMIN, EXECUTIVE, FINANCIAL_ANALYST, ENERGY_TRADER, SALES_MANAGER, AUDITOR |
| `POST/PUT/PATCH/DELETE` (create, terms, submit, terminate, renew, price adjustment, measurements, suppliers, consumer units) | ADMIN, ENERGY_TRADER |
| `POST /contracts/{id}/approve`, `/reject` | ADMIN, EXECUTIVE, ENERGY_TRADER, further restricted by the four-eyes rule below |

All errors are RFC 7807 `application/problem+json`, with `type` = `https://energyflow.example/problems/<slug>`:

| Status | Meaning |
|---|---|
| 400 | `validation-error`, which includes `errors[]` |
| 401 / 403 | Authentication or role failure |
| 403 | `four-eyes-violation` or `approval-required` |
| 404 | Not found, including resources of another tenant |
| 409 | `invalid-state-transition`, `duplicate-measurement`, `already-renewed`, optimistic lock |
| 422 | Business rule violated |

Every response echoes `X-Correlation-Id`. One is generated when the request has none, and it is propagated to logs, the audit log, the outbox and Kafka headers.

## Contract lifecycle

```
DRAFT -> PENDING_APPROVAL -> APPROVED -> ACTIVE -> EXPIRED
  ^            |                 |          |
  +-- reject --+                 +----------+--> TERMINATED
```

- **Create (DRAFT).**
  - A `SALE` needs `customerId`; a `PURCHASE` needs `supplierId`.
  - Supply starts on the first day of a month; `endDate = start + termMonths - 1 day`.
  - Volume and price must be > 0, and flexibility must be within [0, 30]%.
  - Code format: `CV-<year>-<seq>` for sales, `CC-<year>-<seq>` for purchases.
- **Negotiation.** `PUT /terms` on a DRAFT or PENDING_APPROVAL contract creates a new `PROPOSAL` revision.
- **Amendment.** `PUT /terms` on an APPROVED or ACTIVE contract creates an `AMENDMENT` revision, with these limits:
  - It cannot change the supply period. Use renewal or termination instead.
  - If the amended total value exceeds the executive threshold, only EXECUTIVE or ADMIN may amend.
- **Submit.** DRAFT → PENDING_APPROVAL.
- **Approve (four-eyes rule).**
  - The creator can never approve their own contract. For opportunity-born contracts, the creator is the opportunity owner.
  - Total value (`monthlyVolume x price x termMonths`) > **5,000,000.00 BRL**: only EXECUTIVE or ADMIN may approve.
  - Otherwise ENERGY_TRADER, EXECUTIVE or ADMIN may approve.
  - The contract goes straight to ACTIVE when the start date has been reached; otherwise it goes to APPROVED.
  - **Reject** returns it to DRAFT with a reason.
- **Lifecycle job.** Runs daily at `0 5 0 * * *`:
  - APPROVED → ACTIVE once the start date is reached.
  - ACTIVE → EXPIRED once the end date is past.
- **Terminate.** APPROVED or ACTIVE → TERMINATED, with a reason. No measurement is accepted for months after the termination.
- **Renew.** Allowed from ACTIVE or EXPIRED, once per contract.
  - Creates a DRAFT linked by `renewalOfId`, starting the day after `endDate`.
  - Term defaults to 12 months; price and volume can be overridden.
- **IPCA adjustment.**
  - Due in the contract's anniversary month (`adjustmentMonth`), at least 12 months after supply start, at most once per year.
  - `GET /price-adjustment` previews it; `POST` applies it as a `PRICE_ADJUSTMENT` revision.
  - A monthly job (`0 15 0 1 * *`) applies due adjustments automatically.
- **History.** Every change writes a revision (`/revisions`) and an audit row (`/audit`) recording actor, from/to status, detail and correlation ID. `/audit` is returned in insertion order (bigserial id).

## Events (transactional outbox)

Events are written to `outbox_events` in the same transaction as the state change. `OutboxRelay` then publishes them:
- Polls every 500 ms, in batches of 100, ordered by the monotonic `seq` (bigserial) column rather than by timestamp, using `FOR UPDATE SKIP LOCKED`, behind a resilience4j circuit breaker.
- Kafka key = aggregate id.
- Headers: `X-Correlation-Id`, `eventType`, `eventId`, `traceparent`.

Envelope: `{eventId, eventType, schemaVersion, occurredAt, orgId, correlationId, producer, payload}`.

| Topic | When | Payload |
|---|---|---|
| `energy.contract.activated.v1` | Approve straight to ACTIVE, or activation by the job | `contractId, code, type, counterparty{id,name,document}, submarket, startDate, endDate, monthlyVolumeMwh, priceBrlMwh, flexibilityPct, billingDay, paymentTermDays, opportunityId` |
| `energy.contract.terminated.v1` | Terminate | `contractId, terminatedAt, reason` |
| `energy.consumption.measured.v1` | New measurement (not on an idempotent replay) | `measurementId, contractId, customerId, competence, consumedMwh, contractedMwh, billableMwh, deviationMwh, priceBrlMwh, minMwh, maxMwh, submarket, consumerUnitId` |

**Consumer.** `commercial.opportunity.won.v1` (group `energy-trading-service`):
- Upserts the customer projection.
- Creates a SALE contract in **PENDING_APPROVAL**, with default flexibility of 10% and `createdBy` set to the opportunity owner.

The consumer is idempotent twice over:
- `processed_events(event_id)` deduplicates by event.
- A unique index on `(org_id, origin_opportunity_id)` stops a second contract for the same opportunity.

Retries and failures:
- Transient failures retry with exponential backoff (500 ms × 2, 4 attempts), then go to `commercial.opportunity.won.v1.dlq`.
- Malformed events (`InvalidEventException`) go to the DLQ without retry.

## Formulas

Money is `BigDecimal` scale 2 with HALF_EVEN rounding, energy is MWh scale 3, percentages are scale 2. JSON carries every decimal as a string. Intermediate products keep full precision and are rounded once.

**Flexibility band** (per sale contract and month):
```
min       = contracted x (1 - flex%)        max = contracted x (1 + flex%)
billable  = clamp(consumed, min, max)       (take-or-pay: pays at least min, at most max at contract price)
deviation = consumed - contracted           deviation% = deviation / contracted x 100
outside   = consumed - billable             (> 0 above band, < 0 below band)
```

**Profitability and market:**
```
revenue           = billable x contract price
WAPP(sub, month)  = SUM(volume_i x price_i) / SUM(volume_i)   over PURCHASE contracts delivering in that submarket/month
acquisition cost  = billable x WAPP   (falls back to the simulated PLD when nothing was purchased; when neither exists the line is
                    UNAVAILABLE and costComplete=false)
gross margin      = revenue - acquisition cost;   margin% = margin / revenue x 100
settlement cost   = outside x PLD     (energy outside the band settled on the spot market)
exposure(sub)     = (purchased - sold) x PLD      (> 0 long, < 0 short)
portfolio result  = sales revenue - purchase cost + spot settlement of the net position;   result% = result / revenue x 100
IPCA factor       = PRODUCT over the 12 months before the adjustment month of (1 + ipca_m / 100);  new price = round(price x factor, 2)
scenario          = shocked PLD = PLD x (1 + pldShock%); shocked sold = sold x (1 + volumeShock%); impact = shocked exposure - base
```

**Analytics:**
- **Over-consumption risk.** An ordinary least-squares line is fitted over the last 6 monthly consumptions (at least 3 are required), giving `projected = intercept + slope x n`. The contract is flagged when `projected > contracted x (1 + flex%)`.
- **Anomaly.** For each measurement, `z = (x - mean) / sample stddev`, where mean and stddev come from the contract's *other* months (leave-one-out). At least 6 months of history are required, and the measurement is flagged when `|z| >= 2.50`.

**Dashboard** (`from`/`to` in `YYYY-MM`; the default is the last 12 closed months; maximum 36 months). Every figure is aggregated in PostgreSQL. The response contains:
- Monthly lines: purchased, contracted sold, consumed, billable, net position, revenue, acquisition cost, gross margin, purchase cost and settlement cost.
- Net position and exposure per submarket.
- Top and bottom 5 contracts by margin.
- Contracts expiring within 120 days, with a flag showing whether a renewal exists.
- Deviation summary with the top deviations.
- `meta.computeMillis`, also exposed as the Micrometer timer `energyflow.dashboard.build`.

All the numbers above live in `application.yml` under `energyflow.rules`.

## Measured performance (local, full seed, org with ~1000 contracts)

These come from a sequential curl loop against the jar on the host, with an admin token: 30 requests after 3 warm-ups. They are wall-clock times from the client.

| Endpoint | p50 | p95 |
|---|---|---|
| `GET /dashboard?from=2025-12&to=2026-11` | 15.0 ms | 22.2 ms |
| `GET /contracts?page=0&size=20` | 9.0 ms | 11.0 ms |
| `GET /contracts?status=ACTIVE&q=a&size=50` | 8.9 ms | 19.5 ms |
| `GET /analytics/exposure?competence=2026-11` | 4.1 ms | 6.8 ms |
| `GET /analytics/portfolio` (12 months) | 11.2 ms | 39.4 ms |
| `GET /analytics/overconsumption-risk` | 7.3 ms | 12.5 ms |
| `GET /analytics/anomalies` (12 months) | 14.0 ms | 53.4 ms |
| `GET /measurements?size=50` (11 months) | 8.4 ms | 24.1 ms |
| `GET /contracts/{id}/profitability` | 8.6 ms | 28.3 ms |
| `GET /market/pld` | 3.1 ms | 3.6 ms |

When the Docker image runs on the compose network, the first dashboard calls on a cold JVM took 0.4 to 1.0 s. No load test has been run; the numbers above are single-client latencies only.

## Simplifications and known limits

- **Simulated market data.**
  - PLD comes from the seed; there is one price per submarket and month, and no hourly or PLD-by-load-level data.
  - IPCA is a deterministic curve (`V2__simulated_ipca.sql`), not IBGE data.
- **Purchase volumes.** Positions, WAPP and exposure use each purchase contract's *current* terms for every month it delivers. Amendments are not time-sliced in the analytics.
- **Amendment approval.** Amendments of APPROVED or ACTIVE contracts are applied immediately and are not re-submitted for approval. Only the executive-threshold role check applies.
- **Seeded contracts** have revisions but no audit rows, because the audit log starts at the first API or event action.
- **Settlements are the seeded data.** The service does not run a monthly CCEE-style settlement process.
- **Sale contracts only.** Measurements are accepted for sale contracts and closed months only; purchase delivery is assumed firm.
- **Termination** is immediate. There are no termination penalties or notice period.
