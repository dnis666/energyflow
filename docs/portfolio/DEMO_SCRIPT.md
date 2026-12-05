# Demo script (about 12 minutes)

Synthetic portfolio project: say so in the first sentence of any demo. Everything runs locally.

## Before the demo

```bash
node scripts/seed/generate.mjs full
docker compose -f docker-compose.yml -f docker-compose.apps.yml up -d --build
docker compose -f docker-compose.yml -f docker-compose.apps.yml --profile seed run --rm financial-seed
```

Wait until `docker compose ps` shows every service healthy, open http://localhost:8080 in one browser
profile and Jaeger (http://localhost:16687) and Grafana (http://localhost:3301) in tabs. All demo users
use the local-only password `energyflow-demo`.

## 1. Context (1 min)

"A fictitious energy trader in the Brazilian free market buys from generators and sells to corporate
consumers. EnergyFlow covers lead to cash: CRM and pipeline, contract approval, monthly measurement,
invoice, payment, reconciliation and a double-entry ledger. Four services in three languages, one
database each, Kafka between them."

## 2. Executive view (1 min) — user `executivo`

- `/executivo`: revenue, receivables, open position and pipeline on one page, each card fed by a
  different service.

## 3. Pipeline to contract (3 min) — `gerente.vendas`, then `trader`, then `executivo`

1. `/comercial/pipeline`: move an opportunity in `NEGOTIATION` to `CONTRACT_SIGNED`. The board
   recalculates weighted values.
2. Explain: the commercial service writes the stage change and an outbox row in one transaction;
   a relay publishes `commercial.opportunity.won.v1`.
3. As `trader`, `/energia/contratos`: the contract appears as `PENDING_APPROVAL`. Explain the
   four-eyes rule: whoever created a contract cannot approve it, and contracts above R$ 5 million need
   `EXECUTIVE` or `ADMIN`.
4. Approve it. The `X-Correlation-Id` of the original request travels in the Kafka headers; search
   for it in the JSON logs of commercial, trading and financial (billing schedule created) and open
   the per-service traces in Jaeger. The demo stack samples 100% of traces unless `TRACING_SAMPLING`
   is set.

## 4. Measurement to invoice to payment (3 min) — `trader`, then `financeiro`

1. Register a monthly measurement through the API (the console has no form for it):
   `POST /api/v1/energy/contracts/{id}/measurements` with `{"competence": "2026-11", "consumedMwh": "512.345"}`.
   Point out the flexibility band: billable volume is capped at contracted × (1 ± flex%).
   `/energia/consumo` shows the measurement and any deviation.
2. `/financeiro/faturas`: the invoice was issued from `energy.consumption.measured`.
3. Create a PIX charge on the invoice (`POST /api/v1/financial/invoices/{id}/charges` with an
   `Idempotency-Key`). The simulated PSP confirms through a signed webhook, and the ledger gets
   balanced entries.
4. Show the trial balance: debits equal credits.
5. Send the same charge request again with the same `Idempotency-Key`: same response, no second charge.

## 5. Failure behaviour (2 min)

- Stop `financial-service` (`docker compose stop financial-service`), register another measurement,
  start it again: the invoice appears once the consumer catches up, because the event waited in Kafka.
  The e2e suite measured 11.3 s from restart to invoice in one run.
- Mention the dead-letter topics and the runbooks in `docs/runbooks`.

## 6. Tenant isolation and roles (1 min)

- Log in as `admin.vertice` and request an Aurora invoice id directly: 404, not 403.
- As `vendedor`, the pipeline shows only that rep's opportunities.

## 7. Assistant (1 min) — `executivo`

- `/inteligencia`: ask "Quais clientes têm maior risco de inadimplência?". The answer cites the API
  calls it made; it is read-only and scoped to the caller's token. Without an LLM configured it uses the
  deterministic fallback; say which mode is active.

## Closing (30 s)

Point to the case study (`docs/portfolio/PORTFOLIO_CASE_STUDY.md`: what was verified and what
failed), `docs/benchmarks` and the ADRs.
