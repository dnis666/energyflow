# financial-service

Financial bounded context of EnergyFlow. It covers a double-entry ledger, contract-driven billing, accounts receivable and payable, a simulated payment provider (PIX/boleto) with signed webhooks, bank reconciliation, settlements and financial reporting for a Brazilian free-market energy trader.

**All data is synthetic.** The payment provider, CCEE settlements and provider statements are simulated. Responses that depend on them say so (`simulated: true`).

| | |
|---|---|
| Stack | Kotlin 2.4.21 on Java 21, Spring Boot 4.2.0 (webmvc, data-jpa, security oauth2 resource server, kafka, actuator, opentelemetry, restclient), Hibernate 7.4, Flyway 12, PostgreSQL 17, Kafka 4, springdoc 3.2.1, Jackson 3 |
| Port / base path | `8081` / `/api/v1/financial` |
| Database | `energyflow_financial` (user `financial`). One Flyway migration: `src/main/resources/db/migration/V1__financial_schema.sql` |
| OpenAPI | `GET /api/v1/financial/openapi.json`. Exported copy: `packages/api-contracts/financial-service.openapi.json`. Narrative contract: `packages/api-contracts/financial-service.md` |
| Ops | `/actuator/health/{liveness,readiness}`, `/actuator/prometheus`, OTLP traces, ECS JSON logs, `X-Correlation-Id` on every response, graceful shutdown |

## Run

Prerequisite: the infrastructure from the root `docker-compose.yml` is up (postgres, kafka, keycloak, otel-collector).

```bash
cd services/financial-service
export JAVA_HOME=/path/to/jdk-21

./mvnw spring-boot:run                       # migrations only, empty ledger

# one-shot seed load: loads data/seed/<profile>, posts the ledger, then exits
./mvnw -DskipTests package
SEED_PROFILE=full java -jar target/financial-service-0.1.0-SNAPSHOT.jar --spring.profiles.active=seed

./mvnw verify    # unit tests (surefire, *Test) + integration tests (failsafe, *IT, Testcontainers, needs Docker)
                 # merged JaCoCo report: target/site/jacoco/index.html; unit-only: target/site/jacoco-unit
docker build -t energyflow/financial-service .
```

The `seed` profile turns off the outbox relay and the Kafka listeners and exits when the load finishes. Loading is idempotent, so running it twice posts nothing new. To seed while the app keeps running, set `SEED_ENABLED=true` instead.

Token for manual calls, using the local demo realm:

```bash
curl -s -d client_id=energyflow-web -d grant_type=password -d username=financeiro -d password=<demo password> \
  -d scope=openid http://localhost:8180/realms/energyflow/protocol/openid-connect/token | jq -r .access_token
```

### Configuration

| Variable | Default |
|---|---|
| `SERVER_PORT` | `8081` |
| `DB_URL` / `DB_USER` / `DB_PASSWORD` / `DB_POOL_SIZE` | `jdbc:postgresql://localhost:55460/energyflow_financial?reWriteBatchedInserts=true` / `financial` / `financial_local` / `20` |
| `KAFKA_BOOTSTRAP_SERVERS` | `localhost:59092` |
| `OIDC_JWKS_URI` | `http://localhost:8180/realms/energyflow/protocol/openid-connect/certs` |
| `OIDC_ISSUER` | `http://localhost:8180/realms/energyflow` (must match the token `iss`, which is the browser-facing URL) |
| `OIDC_AUDIENCE` | `energyflow-api` |
| `OTLP_TRACES_ENDPOINT` / `TRACING_SAMPLING` | `http://localhost:54318/v1/traces` / `1.0` |
| `LOG_FORMAT` | `ecs` |
| `OUTBOX_RELAY_ENABLED` | `true` |
| `OVERDUE_JOB_CRON` | `0 15 1 * * *` (America/Sao_Paulo) |
| `PAYMENT_PROVIDER_WEBHOOK_SECRET` | local development value only; set a real secret outside local |
| `PAYMENT_PROVIDER_WEBHOOK_URL` | empty, which means the simulated provider calls back `http://127.0.0.1:<port>` |
| `SEED_ENABLED` / `SEED_PROFILE` / `SEED_DIR` / `SEED_EXIT_ON_COMPLETE` | `false` / `dev` / `../../data/seed` / `false` |

## Design

```
domain/            pure Kotlin, no Spring: Money, ledger postings, billing calculator, receivable rules,
                   late fee, installments, provider fees, webhook signature, reconciler, metrics
application/       transactional use cases (billing, payments, receivables, payables, ledger, reconciliation,
                   reporting), outbox, audit, idempotent transaction retry
adapters/in/web    REST controllers, RFC 7807 errors, Idempotency-Key filter, correlation id, pagination
adapters/in/kafka  idempotent consumers (processed_events) with DLQ
adapters/out       JDBC ledger repository, JPA entities, outbox relay, simulated payment provider
seed/              JSON to DB batch loader
```

### Ledger

- **Chart of accounts:** 10 accounts, `1.1.01` cash through `4.2.01` bank fees (`GET /accounts`).
- **Entries:** an entry has two or more lines and is posted once per `(org_id, source_type, source_id)`. Entry ids are deterministic (`UUID.nameUUIDFromBytes(org|type|source)`), so replays and the seed are idempotent.
- **Database guarantees:**
  - A deferred constraint trigger rejects any transaction that leaves an unbalanced entry or an entry with no lines.
  - Triggers reject `UPDATE`, `DELETE` and `TRUNCATE` on `journal_entry`, `journal_line` and `audit_log`.
- **Corrections:** a correction is a reversal entry with the sides swapped, linked through `reversal_of` (unique, so an entry can be reversed only once). Reversing an entry twice returns 409.
- **Trial balance:** `GET /ledger/trial-balance?asOf=` sums by account and reports `balanced`.

### Postings

| Event | Debit | Credit |
|---|---|---|
| Invoice issued | 1.1.02 Receivables | 3.1.01 Energy revenue |
| Payment received | 1.1.01 Cash | 1.1.02 Receivables |
| Provider fee | 4.2.01 Bank fees | 1.1.01 Cash |
| Late fee | 1.1.02 Receivables | 3.2.01 Financial revenue (fine and interest) |
| Supplier bill / payment | 4.1.01 Energy cost / 2.1.01 Payables | 2.1.01 Payables / 1.1.01 Cash |
| CCEE settlement, short (accrual / cash) | 4.1.02 Settlement cost / 2.1.02 CCEE payable | 2.1.02 CCEE payable / 1.1.01 Cash |
| CCEE settlement, long (accrual / cash) | 1.1.03 CCEE receivable / 1.1.01 Cash | 4.1.02 Settlement cost / 1.1.03 CCEE receivable |

### Billing and receivables

- **Contract activation** (`energy.contract.activated.v1`) creates a monthly `billing_schedule` for SALE contracts and a `payable_schedule` for PURCHASE contracts.
- **Consumption measurement** (`energy.consumption.measured.v1`) issues the invoice for that competence. Billable volume is the measured volume clamped to the flexibility band, multiplied by price.
- **Termination** cancels future schedule rows.
- **One invoice per competence:** a partial unique index on `(contract_id, competence)` for non-cancelled ENERGY invoices guarantees it.
- **Overdue job:** marks past-due invoices `OVERDUE` once and emits `financial.invoice.overdue.v1`. Runs daily; `POST /receivables/overdue-scan` triggers it on demand.
- **Late fee:** 2% fine plus 1% per month pro rata die, on the outstanding amount (`GET /invoices/{id}/late-fee`).
- **Installment plans** (`POST /installment-plans`):
  - Rolls overdue invoices of a single customer, plus their late fee, into N `INSTALLMENT` invoices.
  - The originals become `RENEGOTIATED`.
  - The sum of the installments equals principal plus fees exactly; the last installment absorbs rounding.

### Payments

- **Charges:** `POST /invoices/{id}/charges` creates a PIX or boleto charge at the simulated provider.
- **Simulation:** `POST /charges/{id}/simulate` returns 202 and makes the provider call the webhook, with retries and exponential backoff on 5xx/409/429. A charge that is no longer `PENDING` returns 409 `charge-not-pending`.
- **Webhook:** `POST /webhooks/payment-provider` is unauthenticated but requires `X-Provider-Signature: sha256=<hex HMAC-SHA256(body)>`, compared in constant time.
  - The response is `200 {"outcome": "..."}`. Duplicates are recorded and answered `200 {"outcome":"DUPLICATE"}` without side effects.
- **Partial payments and overpayment:** partial payments are supported. Overpayment is rejected; at the webhook the charge becomes `REJECTED` and `financial.payment.failed.v1` is emitted.
- **Concurrency:** invoices, charges and supplier bills carry an `@Version`. Optimistic-lock conflicts are retried with jittered backoff, and `paid_amount <= amount` is also a DB check.
  - `ConcurrencyIT` fires 12 concurrent payments of 300 at a 1000 invoice: exactly 3 succeed and the ledger stays balanced.

### Idempotency-Key

Required on every mutating endpoint except the webhook. Keys are scoped per organization.

| Situation | Response |
|---|---|
| Same key, same request | Replays the stored response with `Idempotent-Replayed: true` |
| Same key, different request | 422 |
| Same key, still in progress | 409 |
| No key | 400 |

### Events

- **Consumed:** `energy.contract.activated.v1`, `energy.contract.terminated.v1`, `energy.consumption.measured.v1`.
  - Each is processed once per `eventId` (`processed_events`, same transaction). A failed attempt rolls back, so no `processed_events` row is written.
  - Each topic has its own listener container, so a record that is backing off on one topic does not block the others.
  - Failures retry 4 times with exponential backoff (0.5 s doubling), then go to `<topic>.dlq`.
  - **Out-of-order events:** there is no ordering across topics, so a measurement can arrive before its contract activation. The service never invoices with guessed terms.
    - `ContractTermsUnknownException` is retryable with its own backoff: 1 s doubling, capped at 30 s, 12 attempts, about 4 minutes in total. `CONSUMER_MISSING_TERMS_MAX_ATTEMPTS` changes the attempt count.
    - Once the activation is consumed, the retry issues the invoice with the contract's real payment term and submarket. The activation builds the full schedule, and the invoice then marks its competence `INVOICED`.
    - If the activation never arrives, the measurement goes to `energy.consumption.measured.v1.dlq`.
- **Produced:** through the transactional outbox (`FOR UPDATE SKIP LOCKED` relay with backoff): `financial.invoice.issued.v1`, `financial.invoice.overdue.v1`, `financial.payment.confirmed.v1`, `financial.payment.failed.v1`.
  - Envelope: `eventId`, `eventType`, `occurredAt`, `orgId`, `correlationId`, `payload`.
  - The `correlationId` is also sent as a Kafka header.

### Security

- **Token validation:** JWT checked against JWKS, issuer, audience `energyflow-api`, and required `org_id` and `sub` claims. Realm roles come from `realm_access.roles`.
- **User identity:** `sub` (the Keycloak user UUID) identifies the caller. It is the principal name and the value stored as audit `actor` and `created_by`. There is no fallback to `preferred_username`.
- **Roles:**

  | Access | Roles |
  |---|---|
  | Read | `FINANCIAL_ANALYST`, `ADMIN`, `EXECUTIVE`, `AUDITOR` |
  | Write | `FINANCIAL_ANALYST`, `ADMIN` |
  | Audit trail (`GET /audit-log`) | `AUDITOR`, `ADMIN` |

  Any other role gets 403.
- **Tenant isolation:** every query is scoped by `org_id` from the token. Another tenant's resources return 404, not 403.
- **Audit trail:** every mutation writes an append-only `audit_log` row with actor, action, entity, SHA-256 before/after hashes and the correlation id.

### Reports

| Endpoint | Content |
|---|---|
| `GET /dashboard?from=&to=` | KPIs (revenue recognized, received, AR outstanding, late fees outstanding, overdue amount and count, DSO, AP outstanding, cash position, settlement result, default rate) and a monthly series |
| `GET /cash-flow?from=&to=` | Realized vs projected inflow and outflow per month |
| `GET /receivables/aging` | Five buckets |
| `GET /customers/{id}/credit-exposure` | One customer's credit exposure |
| `GET /credit-exposure/top-risk` | Customers ranked by exposure vs credit limit and risk rating |
| `GET /settlements` | Settlements |

## Seed

The loader reads `data/seed/<profile>/*.json` and does a JDBC batch insert of customers, suppliers, contract terms, billing schedule, invoices and items, payments and attempts, supplier bills and payments, and settlements. It then posts the ledger in chunks of 5000 entries per transaction.

For ACTIVE contracts it also projects the PENDING billing and payable schedule from the previous month onward, using the same rule as the `contract.activated` handler.

Measured on the `full` profile (local Docker Postgres, MacBook, run on 2026-12-04):

| | |
|---|---|
| Load time | 24.5 s wall clock including JVM start and migrations (reseed of 2026-12-04) |
| Rows | 500 customers, 40 suppliers, 1,000 contracts, 10,489 + 9,770 projected billing schedule rows, 12,114 projected payable rows, 10,000 invoices, 10,000 items, 9,306 payments, 9,882 attempts, 6,300 supplier bills, 6,300 supplier payments, 834 settlements, 1,487 late-fee debit notes |
| Journal entries | **44,328** (88,656 lines). Breakdown: 10,000 invoice, 9,306 payment, 9,306 bank fee, 1,487 late fee, 6,300 supplier bill, 6,300 supplier payment, 834 settlement accrual, 795 settlement cash. Every one of the 10 orgs balances |

The entry count follows directly from the seed data. It is below a 50k target, and the loader does not pad it.

## Simplifications and known limitations

- **Late fees on late seed payments** are booked as separate `LATE_FEE` debit-note invoices (`ND-…`, due 10 days later). They are not folded into the original invoice. The dashboard reports them on their own line and excludes them from the overdue count and default rate.
- **No opening balance.** Cash starts at zero in the first competence; the position comes only from seeded collections, supplier payments and settlements. Purchases are sized to cover 94–103% of each organization's sales per submarket, so the demo organizations end with a positive cash position (Aurora: R$ 57.3 million after the 2026-12-04 reseed).
- **Settlements** become an accrual at the end of the competence month, plus a cash entry only once `settledAt` is in the past. 39 seed settlements settle in the future and have no cash entry yet.
- **Payables** have no approval workflow.
- **Payment provider and bank statement** are both simulated in-process. `POST /reconciliation/statements/simulate` builds a statement from real payments, deliberately drops every 23rd payment, reduces every 31st by 0.10 and adds two unknown references, so every classification (`MATCHED`, `AMOUNT_MISMATCH`, `MISSING_AT_PROVIDER`, `MISSING_IN_LEDGER`) shows up.
- **Build warnings:** the build emits deprecation warnings for `JdbcTemplate.batchUpdate(sql, list, size, setter)` (Spring Framework 7.1). The call still works.
