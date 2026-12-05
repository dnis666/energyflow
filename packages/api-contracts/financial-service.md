# financial-service API contract

Machine-readable spec: `financial-service.openapi.json`, exported from the running service at `GET /api/v1/financial/openapi.json`. The base path is `/api/v1/financial` and the local port is `8081`.

## Conventions

- **Auth:** `Authorization: Bearer <JWT>` from the `energyflow` Keycloak realm.
  - Required claims: issuer, audience `energyflow-api`, `org_id` and `sub`. Roles come from `realm_access.roles`.
  - `sub` is the user identity recorded as audit `actor` and `created_by`.
  - Every resource is scoped to the token's `org_id`. A resource from another organization returns **404**.
- **Money and energy:** JSON strings with fixed scale. Money uses 2 decimals, HALF_EVEN (`"185043.73"`); energy uses 3 decimals (`"100.000"`). Never use JSON numbers for amounts.
- **Dates and periods:** dates are ISO `YYYY-MM-DD`, instants are ISO-8601 UTC, and competences are `YYYY-MM`.
- **Pagination:** `?page=0&size=20&sort=field,asc|desc`. The maximum size is 200, and `sort` accepts only whitelisted fields; anything else returns 422.
  - Response shape: `{ "items": [], "page": 0, "size": 20, "total": 123 }`.
- **Idempotency:** every `POST` except the webhook requires `Idempotency-Key` (max 128 characters).

  | Situation | Response |
  |---|---|
  | Same key and same method, path, query and body | Stored response replayed with `Idempotent-Replayed: true` |
  | Same key, different request | 422 |
  | Same key, original still running | 409 |
  | Missing key | 400 |

- **Correlation:** `X-Correlation-Id` is accepted (`[A-Za-z0-9-_.:]{1,128}`) or generated, echoed on every response, and copied into logs, audit rows and produced events.
- **Errors:** RFC 7807 `application/problem+json` with `type`, `title`, `status`, `detail`, `instance`, plus `errors[]` (field, message) on validation failures. Validation messages are pt-BR.

  | Status | Meaning |
  |---|---|
  | 400 | Validation |
  | 401 | No or invalid token, or bad webhook signature |
  | 403 | Role |
  | 404 | Not found or other tenant |
  | 409 | Conflict or optimistic lock exhausted |
  | 422 | Business rule, for example overpayment or a non-overdue invoice in an installment plan |

## Roles

| Access | Roles |
|---|---|
| READ | `FINANCIAL_ANALYST`, `ADMIN`, `EXECUTIVE`, `AUDITOR` |
| WRITE | `FINANCIAL_ANALYST`, `ADMIN` |
| AUDIT | `AUDITOR`, `ADMIN` |

Any other role receives 403.

## Endpoints

| Method | Path | Access | Notes |
|---|---|---|---|
| GET | `/accounts` | READ | Chart of accounts |
| GET | `/ledger/entries` | READ | Filters `from`, `to`, `sourceType`; sort `entryDate\|postedAt`; paged |
| GET | `/ledger/entries/{id}` | READ | Entry with lines |
| POST | `/ledger/entries` | WRITE | Manual entry `{entryDate?, description, lines:[{account, side:"D"\|"C", amount}]}`; must balance (422) |
| POST | `/ledger/entries/{id}/reversal` | WRITE | `{reason}`; a second reversal returns 409 |
| GET | `/ledger/trial-balance` | READ | `asOf?`; rows per account plus `balanced` |
| GET | `/invoices` | READ | Filters `status`, `customerId`, `competence`, `kind`, `dueFrom`, `dueTo`; sort `issueDate\|dueDate\|amount\|number\|status` |
| GET | `/invoices/{id}` | READ | `{invoice, items, payments, charges}` |
| POST | `/invoices` | WRITE | Manual issue `{contractId, competence, billableMwh, priceBrlMwh?}`; one ENERGY invoice per contract and competence (409) |
| GET | `/invoices/{id}/late-fee` | READ | `asOf?`; `{invoiceId, outstanding, dueDate, daysLate, fine, interest, total}` (2% fine + 1% per month pro rata die) |
| POST | `/invoices/{id}/payments` | WRITE | Manual payment `{amount, method:"PIX"\|"BOLETO"\|"TED", paidAt?, reference?}`; partial allowed, overpayment 422 |
| POST | `/invoices/{id}/charges` | WRITE | `{method:"PIX"\|"BOLETO", amount?}` creates a charge at the simulated provider |
| GET | `/charges/{id}` | READ | Charge with status `PENDING\|CONFIRMED\|FAILED\|REJECTED` |
| POST | `/charges/{id}/simulate` | WRITE | `{outcome:"PAID"\|"FAILED", amount?, failureReason?}`; returns 202, the provider then calls the webhook. 409 `charge-not-pending` if the charge is no longer `PENDING` |
| POST | `/webhooks/payment-provider` | public, HMAC | Header `X-Provider-Signature: sha256=<hex>`; returns `{outcome}`: `CONFIRMED`, `FAILED`, `REJECTED` (overpayment), `DUPLICATE`, `IGNORED_<chargeStatus>`, `UNKNOWN_REFERENCE`, `UNKNOWN_INVOICE`. A bad or missing signature returns 401 |
| GET | `/payments` | READ | Filters `invoiceId`, `from`, `to`; sort `paidAt\|amount`; paged |
| GET | `/receivables/aging` | READ | `asOf?`; `{asOf, buckets:[{bucket, code, count, outstanding}], totalOutstanding}` with codes `NOT_DUE`, `DAYS_0_30`, `DAYS_31_60`, `DAYS_61_90`, `DAYS_90_PLUS` |
| POST | `/receivables/overdue-scan` | WRITE | Runs the overdue job now; `{markedOverdue}` |
| POST | `/installment-plans` | WRITE | `{invoiceIds[], installments 1..36, firstDueDate, includeLateFees=true}`; 201 with the plan |
| GET | `/installment-plans/{id}` | READ | |
| GET | `/billing-schedule` | READ | Filters `contractId`, `status`; paged |
| GET | `/payables` | READ | Supplier bills, filter `status` |
| POST | `/payables` | WRITE | `{contractId, competence, volumeMwh?, amount?, issueDate?, dueDate?}` |
| POST | `/payables/{id}/payments` | WRITE | `{amount?, paidAt?}` |
| GET | `/reconciliation/statements` | READ | Imported statements |
| POST | `/reconciliation/statements` | WRITE | `{periodFrom, periodTo, lines:[{providerReference, amount, paidAt}]}`; 201 with a `ReconciliationReport`: `{statementId, periodFrom, periodTo, source, importedAt, summary:{<result>: count}, items: Page<{result, providerReference, paymentId, ledgerAmount, providerAmount}>}` (first page, size 50) |
| POST | `/reconciliation/statements/simulate` | WRITE | `{periodFrom, periodTo}` builds a statement from real payments with injected discrepancies; 201 with the same `ReconciliationReport` |
| GET | `/reconciliation/statements/{id}` | READ | Items classified `MATCHED`, `AMOUNT_MISMATCH`, `MISSING_AT_PROVIDER`, `MISSING_IN_LEDGER`; filter `result`; paged |
| GET | `/customers` | READ | Customer projection; search `q`; paged |
| GET | `/customers/{id}` | READ | |
| GET | `/customers/{id}/credit-exposure` | READ | `{creditLimit, outstanding, overdue, scheduledNext3Months, exposure, availableLimit, utilizationPct, riskRating}` |
| GET | `/credit-exposure/top-risk` | READ | `limit?` (default 20, max 100); customers ranked by risk-weighted exposure |
| GET | `/cash-flow` | READ | `from`, `to` (competence); realized vs projected in and out per month |
| GET | `/settlements` | READ | `from`, `to`; CCEE settlements (simulated) |
| GET | `/dashboard` | READ | `from?`, `to?`; `kpis` plus a `monthly` series |
| GET | `/audit-log` | AUDIT | Filters `action`, `entityType`, `entityId`; paged, newest first |

Operational endpoints (no auth): `/actuator/health`, `/actuator/health/liveness`, `/actuator/health/readiness`, `/actuator/prometheus`, `/api/v1/financial/openapi.json`.

## Dashboard KPIs

`revenueRecognized`, `received`, `arOutstanding`, `lateFeesOutstanding`, `overdueAmount`, `overdueCount`, `dsoDays`, `apOutstanding`, `cashPosition`, `settlementResult`, `defaultRatePct`. All amounts are strings, and all are derived from the ledger and the receivable sub-ledger.

## Events

Every event uses the same envelope: `{eventId, eventType, occurredAt, orgId, correlationId, payload}`. The `correlationId` is also sent as a Kafka header.

| Direction | Topic | Effect / payload |
|---|---|---|
| consumed | `energy.contract.activated.v1` | Builds the billing schedule (SALE) or payable schedule (PURCHASE) and upserts contract terms and the customer projection |
| consumed | `energy.contract.terminated.v1` | Cancels future pending schedule rows |
| consumed | `energy.consumption.measured.v1` | Issues the competence invoice; billable volume is clamped to the flexibility band |
| produced | `financial.invoice.issued.v1` | `{invoiceId, number, contractId, customerId, competence, amount, issueDate, dueDate}` |
| produced | `financial.invoice.overdue.v1` | `{invoiceId, customerId, amount, outstanding, dueDate, daysOverdue}` |
| produced | `financial.payment.confirmed.v1` | `{paymentId, invoiceId, customerId, amount, paidAt, method, invoiceStatus}` |
| produced | `financial.payment.failed.v1` | `{attemptId, invoiceId, customerId, amount, reason, attemptedAt}` |

Consumers deduplicate by `eventId`. A failed attempt writes no `processed_events` row. After 4 failed attempts with exponential backoff, a message is moved to `<topic>.dlq`.

A `consumption.measured` event for a contract whose activation has not been consumed yet is never invoiced with guessed terms. It is retried with a longer backoff (1 s doubling, capped at 30 s, 12 attempts, about 4 minutes) until the activation arrives, then moved to `<topic>.dlq`.
