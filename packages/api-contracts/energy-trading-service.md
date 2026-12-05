# energy-trading-service API (v1)

Base: `/api/v1/energy`. Through the gateway this is `http://localhost:8080/api/v1/energy`; direct access is on `:8082`.

Full schema: `energy-trading-service.openapi.json`, exported from springdoc. `POST /contracts` returns `201`; `POST /contracts/{id}/measurements` returns `201` for a new measurement and `200` for an idempotent replay.

Timestamps (`createdAt`, `approvedAt`, `activatedAt`, audit `occurredAt`) are real UTC instants. `Dashboard.referenceDate` is the business date (pinned to `2026-12-04` in the demo environment), which can differ from the UTC date of the timestamps.

## Conventions

- **Auth.** Send `Authorization: Bearer <Keycloak access token>`. The tenant is the token's `org_id`. A resource of another tenant returns `404`.
- **Decimals** are JSON **strings**:
  - money: 2 decimals (`"219.90"`)
  - MWh: 3 decimals (`"800.000"`)
  - percentages: 2 decimals (`"10.00"`)
  - Send them as strings as well.
- **Dates:**
  - `YYYY-MM-DD` for dates.
  - `YYYY-MM` for competence/month (`from`, `to`, `competence`).
  - ISO-8601 UTC for timestamps.
- **Pagination:**
  - Request: `?page=0&size=20&sort=field,asc|desc`. `size` is at most 200.
  - Response: `{ items: [], page, size, total }`.
- **Errors** are `application/problem+json`: `{ type, title, status, detail, instance, errors?: [{field, message}] }`.
  - `type` ends with one of these slugs: `validation-error`, `bad-request`, `not-found`, `forbidden-operation`, `four-eyes-violation`, `approval-required`, `conflict`, `invalid-state-transition`, `duplicate-measurement`, `already-renewed`, `business-rule-violation`.
  - Statuses: 400, 401, 403, 404, 409, 422.
- **Correlation.** Send `X-Correlation-Id` (optional). It is echoed back.
- **Enums:**
  - `type`: SALE | PURCHASE
  - `status`: DRAFT | PENDING_APPROVAL | APPROVED | ACTIVE | EXPIRED | TERMINATED
  - `submarket`: SE | S | NE | N
  - revision `kind`: ORIGINAL | PROPOSAL | AMENDMENT | PRICE_ADJUSTMENT
- **Roles:**
  - GET (and `POST /market/scenarios`): ADMIN, EXECUTIVE, FINANCIAL_ANALYST, ENERGY_TRADER, SALES_MANAGER, AUDITOR.
  - Other writes: ADMIN, ENERGY_TRADER.
  - approve/reject: ADMIN, EXECUTIVE, ENERGY_TRADER.
  - The creator can never approve their own contract.
  - Total value > 5,000,000.00 BRL needs EXECUTIVE or ADMIN.

## Contracts

| Method | Path | Body / query | Returns |
|---|---|---|---|
| GET | `/contracts` | `status, type, submarket, customerId, supplierId, q` (code or counterparty), `page, size, sort` (code, startDate, endDate, status, counterpartyName, monthlyVolumeMwh, priceBrlMwh, createdAt) | Page<ContractSummary> |
| POST | `/contracts` | `{type*, customerId (SALE), supplierId (PURCHASE), monthlyVolumeMwh*, priceBrlMwh*, flexibilityPct="10.00", startDate* (1st of month), termMonths*, energySource?, billingDay?, paymentTermDays?}` | 201 Contract (DRAFT) |
| GET | `/contracts/{id}` | | Contract |
| PUT | `/contracts/{id}/terms` | `{monthlyVolumeMwh*, priceBrlMwh*, flexibilityPct*, startDate?, termMonths?, reason?}` | Contract (a proposal while negotiating, an amendment when APPROVED or ACTIVE) |
| POST | `/contracts/{id}/submit` | | Contract (PENDING_APPROVAL) |
| POST | `/contracts/{id}/approve` | | Contract (APPROVED, or ACTIVE if the start date has passed) |
| POST | `/contracts/{id}/reject` | `{reason*}` | Contract (DRAFT) |
| POST | `/contracts/{id}/terminate` | `{reason*}` | Contract (TERMINATED) |
| POST | `/contracts/{id}/renew` | `{termMonths?, priceBrlMwh?, monthlyVolumeMwh?}` (body optional) | Contract (the new DRAFT, with `renewalOfId`) |
| GET | `/contracts/{id}/price-adjustment` | | `{due, reason, competence, windowStart, windowEnd, factor, currentPriceBrlMwh, adjustedPriceBrlMwh, simulatedIndex}` |
| POST | `/contracts/{id}/price-adjustment` | | Contract (422 if not due) |
| GET | `/contracts/{id}/revisions` | | `[{revisionNo, kind, monthlyVolumeMwh, priceBrlMwh, flexibilityPct, startDate, endDate, termMonths, effectiveFrom, reason, createdBy, createdAt}]` |
| GET | `/contracts/{id}/audit` | | `[{id, action, fromStatus, toStatus, actor, detail, correlationId, occurredAt}]` |
| GET | `/contracts/{id}/consumption` | | `[{competence, contractedMwh, consumedMwh, billableMwh, minMwh, maxMwh, deviationMwh, deviationPct, outsideBandMwh, zScore (nullable), anomaly}]` |
| POST | `/contracts/{id}/measurements` | `{competence* "YYYY-MM", consumedMwh*, consumerUnitId?, source?}` | 201 Measurement. A replay of the same value returns 200; a different value for the same month returns 409 |
| GET | `/contracts/{id}/profitability` | `from, to` | `{contractId, code, from, to, revenueBrl, costBrl, marginBrl, marginPct, settlementCostBrl, costComplete, months:[{competence, billableMwh, priceBrlMwh, unitCostBrlMwh, costBasis (WAPP\|PLD\|UNAVAILABLE), revenueBrl, costBrl, marginBrl, marginPct, settlementCostBrl}]}` |

`ContractSummary` = `{id, code, type, status, counterpartyName, submarket, startDate, endDate, monthlyVolumeMwh, priceBrlMwh, flexibilityPct, totalValueBrl}`

`Contract` = `ContractSummary` plus:
- `customerId`, `supplierId`, `counterpartyDocument`, `energySource`, `termMonths`
- `priceIndex`, `adjustmentMonth`, `lastAdjustedYear`, `billingDay`, `paymentTermDays`
- `renewalOfId`, `originOpportunityId`, `currentRevision`
- `createdBy`, `approvedBy`, `approvedAt`, `activatedAt`, `terminatedAt`, `terminationReason`
- `version`, `createdAt`, `updatedAt`

`Measurement` = `{id, contractId, customerId, consumerUnitId, competence, consumedMwh, contractedMwh, minMwh, maxMwh, billableMwh, deviationMwh, deviationPct, outsideBandMwh, priceBrlMwh, source, createdAt}`

## Counterparties

| Method | Path | Body / query | Returns |
|---|---|---|---|
| GET | `/customers` | `submarket, q, page, size, sort` | Page<`{id, legalName, tradeName, cnpj, segment, submarket, status}`> |
| GET | `/customers/{id}` | | `{customer, consumerUnits:[ConsumerUnit]}` |
| GET | `/suppliers` | `q, page, size, sort` | Page<`{id, name, cnpj, energySource, submarket}`> |
| GET | `/suppliers/{id}` | | Supplier |
| POST | `/suppliers` | `{name*, cnpj*, energySource*, submarket*}` | Supplier |
| GET | `/consumer-units` | `customerId` | `[ConsumerUnit]` |
| POST | `/consumer-units` | `{customerId*, code*, distributor*, voltageClass*, contractedDemandKw*}` | ConsumerUnit |

`ConsumerUnit` = `{id, customerId, code, distributor, submarket, voltageClass, contractedDemandKw}`

Customers are not created here. They come from the seed and from `commercial.opportunity.won.v1`.

## Market (simulated)

| Method | Path | Body / query | Returns |
|---|---|---|---|
| GET | `/market/pld` | `submarket?, from, to` | `[{submarket, competence, priceBrlMwh, simulated}]` |
| GET | `/market/settlements` | `submarket?, from, to` | `[{competence, submarket, purchasedMwh, soldMwh, netPositionMwh, pldBrlMwh, amountBrl, direction, settledAt, simulated}]` |
| POST | `/market/scenarios` | `{competence? "YYYY-MM", pldShockPct*, volumeShockPct*}` | `{submarkets:[{submarket, purchasedMwh, soldMwh, shockedSoldMwh, pldBrlMwh, shockedPldBrlMwh, baseExposureBrl, shockedExposureBrl, impactBrl}], baseExposureBrl, shockedExposureBrl, impactBrl}` |

## Analytics and dashboard

| Method | Path | Query | Returns |
|---|---|---|---|
| GET | `/dashboard` | `from, to` (default: last 12 closed months; maximum 36) | Dashboard |
| GET | `/analytics/exposure` | `competence` | `{competence, submarkets:[{submarket, purchasedMwh, soldMwh, netMwh, pldBrlMwh, exposureBrl, position (LONG\|SHORT)}], totalExposureBrl, pldSimulated}` |
| GET | `/analytics/portfolio` | `from, to` | `{from, to, result:{salesRevenueBrl, purchaseCostBrl, spotSettlementBrl, resultBrl, resultPct}}` |
| GET | `/analytics/overconsumption-risk` | | `[{contractId, code, customerId, customerName, contractedMwh, upperLimitMwh, projectedMwh, projectedPctOfContracted, trendMwhPerMonth, monthsAnalysed, lastConsumedMwh}]` |
| GET | `/analytics/anomalies` | `from, to` | `[{contractId, code, customerName, competence, consumedMwh, contractedMwh, zScore}]` |
| GET | `/measurements` | `from, to, contractId?, page, size, sort` (competence, consumedMwh, …) | Page<Measurement> |

`Dashboard` fields:
- `from`, `to`, `referenceDate`
- `months[]`: `{competence, purchasedMwh, contractedSoldMwh, consumedMwh, billableMwh, netPositionMwh, revenueBrl, acquisitionCostBrl, grossMarginBrl, grossMarginPct, purchaseCostBrl, settlementCostBrl}`
- `netPositionBySubmarket[]`: `{submarket, purchasedMwh, soldMwh, netMwh, exposureBrl}`
- `topContracts[]` and `bottomContracts[]`: `{contractId, code, counterpartyName, submarket, status, billableMwh, revenueBrl, costBrl, marginBrl, marginPct}`
- `expiringContracts[]`: `{contractId, code, type, counterpartyName, submarket, endDate, daysToExpire, monthlyVolumeMwh, priceBrlMwh, renewalCreated}`
- `deviations`: `{measurements, aboveBand, belowBand, aboveBandMwh, belowBandMwh, netDeviationMwh, settlementCostBrl, top:[{contractId, code, counterpartyName, competence, contractedMwh, consumedMwh, deviationMwh, deviationPct, outsideBandMwh, settlementCostBrl}]}`
- `meta`: `{pldSimulated, computeMillis, expiringWindowDays}`

## Events published (Kafka, JSON envelope `{eventId, eventType, schemaVersion, occurredAt, orgId, correlationId, producer, payload}`)

- `energy.contract.activated.v1`
- `energy.contract.terminated.v1`
- `energy.consumption.measured.v1`

Consumed: `commercial.opportunity.won.v1`. Failures go to the DLQ `commercial.opportunity.won.v1.dlq`.
