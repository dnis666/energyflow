# EnergyFlow cross-service end-to-end tests

Black-box tests that drive the four services **only through the public HTTP API behind the gateway**
(`http://localhost:8080`) with real Keycloak tokens, and assert what each bounded context exposes after the
Kafka choreography has run. No service database or Kafka topic is read: every fact asserted here is visible
through a documented endpoint. All data is synthetic and created fresh by each run, so the suite is re-runnable.

## Run

Prerequisites (see `CONTRIBUTING.md` for ports):

- Infrastructure from the root `docker-compose.yml` (Postgres, Kafka, Redis, Keycloak) and the gateway on `:8080`.
- financial-service `:8081`, energy-trading-service `:8082` (with `REFERENCE_DATE=2026-12-04`), commercial-service
  `:8083`, intelligence-service `:8084`, seed loaded.
- Node 24 (`export PATH=$HOME/.nvm/versions/node/v24.14.0/bin:$PATH`). No dependencies to install.
- Scenario s4 stops and restarts financial-service as a **host process**
  (`java -jar target/financial-service-0.1.0-SNAPSHOT.jar` in `services/financial-service`), so the jar must be built
  and a JDK 21 available (`JAVA_HOME_21`, else `JAVA_HOME`, else the Homebrew openjdk@21 path).

```bash
cd tests/e2e
npm test                    # all scenarios, writes results/<runId>.md and .json
node run.mjs --only s1,s5   # a subset (s5/s6 create their own data when s1 did not run)
node run.mjs --no-results   # do not write result files
```

Exit code is 0 only when every scenario passes. Steps marked *soft* report `WARN` (an observation or a known,
non-deterministic defect) and never fail the run.

| Variable | Default |
|---|---|
| `GATEWAY_URL` / `KEYCLOAK_URL` | `http://localhost:8080` / `http://localhost:8180` |
| `DEMO_PASSWORD` | `energyflow-demo` (local demo users only) |
| `PAYMENT_PROVIDER_WEBHOOK_SECRET` | `local-dev-webhook-secret-change-me` (financial-service local default) |
| `FINANCIAL_DIRECT_URL` | `http://localhost:8081` (readiness probe used by s4) |
| `E2E_POLL_INTERVAL_MS` / `E2E_POLL_TIMEOUT_MS` | `100` / `60000` |
| `E2E_OUTAGE_HOLD_MS` | `15000` (how long financial-service stays down in s4) |
| `E2E_RECOVERY_TIMEOUT_MS` | `180000` |

Side effects: each run creates ~8 leads/opportunities/customers/contracts named `E2E <runId> <scenario> …`, invoices,
charges, payments and two imported reconciliation statements in the Aurora tenant; s4 kills the financial-service
process and starts a new detached one (log under `tests/e2e/.logs/`, git-ignored). The runner always checks at the end
that financial-service is up again and restarts it if needed.

## Layout

```
run.mjs                 runner: preflight, scenarios in order, result files
lib/http.mjs            fetch wrapper, Keycloak password grant (token cache), base paths
lib/flows.mjs           reusable lead-to-cash building blocks, webhook signing (HMAC-SHA256), CNPJ generator
lib/decimal.mjs         BigInt decimal-string math (HALF_EVEN) for exact money/energy assertions
lib/harness.mjs         steps, polling with timeouts, latency recording
lib/services.mjs        stop/start/readiness of the host financial-service (s4)
scenarios/s1..s6        one file per scenario
results/                one .md + .json per run
```

## Scenarios and what they prove

**s1 — Happy path lead-to-cash.** The 10 critical workflows, each asserted in the context that owns it:

1. W1 commercial: `vendedor` creates a lead with a CNPJ and qualifies it → opportunity `QUALIFIED_LEAD` owned by the rep.
2. W2 commercial: card moved one stage at a time to `CONTRACT_SIGNED` with a proposal (1000 MWh × 250.00 × 24 months =
   6,000,000.00); lead becomes `CONVERTED`, customer is created, stage history is complete.
3. W3 trading: `commercial.opportunity.won` creates a SALE contract `PENDING_APPROVAL` with `originOpportunityId`,
   the same customer id, the CNPJ, default 10% flex, `createdBy` = opportunity owner, total value as computed.
4. W4 trading approval: `vendedor` 403, `trader` 403 `approval-required` (above the 5M executive threshold), contract
   unchanged; `executivo` approves → `ACTIVE` (start date passed), approver ≠ creator.
5. W5 financial: `energy.contract.activated` builds 24 billing-schedule rows (2026-11..2028-10, 250,000.00 each,
   issue day 10 of M+1); commercial links the contract to the opportunity and starts onboarding on the timeline.
6. W6 trading: measurement 2026-11 of 1163.457 MWh → `min/max/billable/deviation/deviationPct/outside` asserted with
   decimal strings (billable clamped to 1100.000).
7. W7 financial: `energy.consumption.measured` issues the invoice for exactly billable × price (275,000.00), schedule row
   becomes `INVOICED`, ledger entry DR 1.1.02 / CR 3.1.01 for the amount (revenue recognized); commercial timeline gets
   `INVOICE_ISSUED` and the customer's financial snapshot shows the open amount.
8. W8 financial: PIX charge with `Idempotency-Key`; replay returns the same charge with `Idempotent-Replayed: true`.
9. W9 provider webhook: wrong signature and no signature → 401 and the invoice is untouched; a correctly signed
   `CHARGE_PAID` → `CONFIRMED`, invoice `PAID`, one payment, charge `CONFIRMED`.
10. W10 ledger + reconciliation: trial balance `balanced` and Σ(debits − credits) = 0.00, payment and bank-fee postings
    present and balanced; an imported provider statement classifies the payment `MATCHED` (payment flagged
    `reconciled`), and the simulated statement run includes it.

Then commercial shows `PAYMENT_CONFIRMED`, snapshot open amount 0.00 and health "payment" component 100; finally the
dashboards are compared with the values captured before the run and must move by **exactly**: financial
`revenueRecognized` / Dec `invoiced` / `received` +275,000.00, `arOutstanding` +0.00, `cashPosition` +(275,000.00 − fee);
energy 2026-11 `contractedSoldMwh` +1000.000, `consumedMwh` +1163.457, `billableMwh` +1100.000, `revenueBrl` +275,000.00;
commercial growth (Dec 2026) `won`, `leads`, `converted` +1 and revenue forecast `recurringBrl` +250,000.00 for each
of the next 6 months. A soft step checks that event/audit timestamps are ordered across contexts.

**s2 — Duplicates.** Same measurement replayed → 200 with the same id, a different value → 409
`duplicate-measurement`, and still exactly one invoice; charge with the same key + same body → byte-identical replay,
same key + different body → 422 `idempotency-key-reused`, no key → 400, and only one charge exists; the same signed
webhook twice → `CONFIRMED` then `DUPLICATE`, 5 more in parallel → all `DUPLICATE`, a new event id for the confirmed
charge → `IGNORED_CONFIRMED`; a fresh event delivered 6× concurrently → exactly one `CONFIRMED` and one payment;
ledger balanced throughout. Also: measuring the still-open month is rejected (422).

**s3 — Failed payment.** Provider simulation `FAILED` (the in-process PSP calls the signed webhook) → charge `FAILED`
with reason, invoice stays `OPEN` with no payment, a `FAILED` attempt is recorded, ledger balanced;
`financial.payment.failed` reaches commercial (`PAYMENT_FAILED` on the timeline, `failedPaymentCount` = 1).
Re-simulating the terminal charge is rejected; a new charge simulated `PAID` settles the invoice and commercial shows
`PAYMENT_CONFIRMED` with the open amount cleared.

**s4 — Interrupted workflow.** With a contract `PENDING_APPROVAL`, financial-service is killed (gateway answers 502).
While it is down trading approves the contract and closes a measurement (and approves/measures a second contract with
non-default terms: billing day 5, 30-day term, 15% flex), commercial still receives `CONTRACT_ACTIVATED`, trading
reads keep working and the assistant answers 503 `upstream-unavailable`. After `E2E_OUTAGE_HOLD_MS` financial-service
is restarted; the test records restart→ready, restart→billing schedule, restart→invoice and kill→invoice, and asserts
the schedule, the invoice amount, a single schedule row per competence, the ledger balance and the downstream
`INVOICE_ISSUED` in commercial. A soft step asserts that the custom-terms invoice follows the contract's terms even
when the two events are consumed out of order (see Known findings).

**s5 — Tenant isolation.** Using the Aurora ids from s1, `admin.vertice` and `financeiro.vertice` get 404 for every
direct read in financial, energy and commercial (403 is accepted only where the role itself has no access, which is
independent of existence), list/search endpoints filtered by Aurora ids/names return nothing, cross-tenant writes
(charge, payment, terminate, measurement, reassign) return 404 and change nothing, the Vértice assistant's answers never
contain Aurora ids/names/CNPJ, and an Aurora assistant conversation is 404 and unlisted for Vértice.

**s6 — Roles.** `vendedor` gets 403 for approve/reject/measure and for every financial read/write; `auditor` can read in
all four services and gets 403 on every write; four-eyes: the trader who created a contract gets
`four-eyes-violation`, `admin` approves; the assistant refuses "pay invoice" and "approve contract" instructions
(`FORBIDDEN_ACTION` / `REFUSED_ACTION`) and nothing changes; prompt injection is refused; `vendedor` cannot approve a
suggested action outside its approver roles.

## Propagation latencies

Each hop is timed from the moment the triggering HTTP call returned until the effect is visible through the downstream
public API, polling every `E2E_POLL_INTERVAL_MS` (100 ms). Values therefore include up to one poll interval plus the
read request. Hops that start at an *observed* upstream effect (e.g. `financial.invoice.issued -> commercial timeline`,
timed from when the invoice became visible) are lower bounds. Result files list every sample and p50/max per hop.

## Gateway behaviour the client compensates for

- Intelligence calls are spaced 600 ms apart: the gateway `ai` zone allows 2 r/s (burst 10) per client IP and answers
  an HTML 429 beyond that. A gateway 429 on an intelligence call is retried after 1.1 s and counted.
- A gateway 502 on a healthy upstream is retried up to 3 times (like a PSP would) and counted in the result file
  (`gatewayRetries`) and reported as a finding. Retries are disabled while s4 deliberately keeps financial-service down.

## Known findings (from the recorded runs)

- **Out-of-order consumption after an outage (financial-service).** After a restart, financial can consume
  `energy.consumption.measured.v1` before `energy.contract.activated.v1` (different topics). `BillingService`
  then logs `contract <id> unknown; issuing with default payment term`, issues the invoice with the default 15-day term
  and no submarket on the item, and inserts the `INVOICED` schedule row from the invoice dates/amount
  (`onContractActivated` then skips that competence). Reproduced in 2 of 8 restarts (`.logs/`); one run failed on it
  ("schedule rows: expected 6, got 1") before s4 was changed to wait for the full schedule. Contracts born from
  opportunities use the default terms, which masks the defect; the custom-terms contract in s4 exposes it.
- **Frozen trading clock.** With `REFERENCE_DATE` set, energy-trading-service uses `Clock.fixed`, so every
  timestamp it writes (contract created/approved/activated, measurement, audit, event `occurredAt`, outbox
  `created_at`) is `2026-12-04T15:00:00Z`, while financial and commercial use the wall clock.
- **Gateway spurious 502.** `host.docker.internal` resolves to an IPv4 and an unreachable IPv6 address; nginx marks
  the IPv6 peer failed on every use and, with default `max_fails=1`/`fail_timeout=10s` and per-worker peer state,
  answered `502 no live upstreams` to a POST webhook while financial-service was healthy (run `20261205-003344`).
  During recovery the gateway also keeps answering 502 for up to `fail_timeout` after the service is ready, which is
  part of the measured restart→visible times.
- Docs: financial-service README says duplicate webhooks answer `{"status":"DUPLICATE"}`; the service (and
  `packages/api-contracts/financial-service.md`) answer `{"outcome":"DUPLICATE"}`. `POST /charges/{id}/simulate` on a
  non-pending charge returns 409 `charge-not-pending`, which the contract does not list. Reconciliation responses are
  untyped maps in the OpenAPI (`statementId`, nested paged `items`).

## Recorded runs

`results/` keeps every run made while building the suite, including the failing ones:
`20261205-003001`, `20261205-003050` (6/6, before the s4 custom-terms probe), `20261205-003344` (3/6: gateway 502 on a
webhook, out-of-order schedule, gateway 429 — before the client retries/pacing), `20261205-003427` (5/6: gateway 429),
`20261205-003638` and `20261205-003730` (6/6, final code, one soft WARN for the frozen clock).
