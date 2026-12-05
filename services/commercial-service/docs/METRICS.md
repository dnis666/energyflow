# commercial-service — metric definitions

All data is **synthetic**. Every number below is computed from this service's own tables (CRM data
plus projections built from `energy.*` / `financial.*` events). Money uses `decimal.js` end to end
and is serialized as decimal strings (`"1234.56"`); ratios are decimal strings in `[0, 1]`
(`"0.2500"`), not percentages, unless the field name ends in `Pct`.

"Today" is `Clock.now()`: the real clock, or `REFERENCE_DATE` (`YYYY-MM-DD`) when set, so that
demos and tests line up with the seed's reference date.

Source code: `src/growth/formulas.ts` (pure functions, unit tested in `formulas.spec.ts`),
`src/cx/health-score.ts`, `src/cx/churn-risk.ts`, `src/cx/sla.ts`, `src/crm/lead-scoring.ts`.

## Period

`GET /growth/metrics?from=YYYY-MM-DD&to=YYYY-MM-DD`. Default: the 12 full calendar months ending on
the last day of the previous month. `from > to` → 400; periods longer than 5 years → 400.
Period bounds are inclusive (`to` extends to 23:59:59.999 UTC).

## Pipeline stages and probabilities

| Stage | Probability |
|---|---|
| NEW_LEAD | 5% |
| QUALIFIED_LEAD | 10% |
| CONTACT_ESTABLISHED | 20% |
| PROPOSAL | 40% |
| NEGOTIATION | 65% |
| CONTRACT_SIGNED | 100% |
| LOST | 0% |

Fixed, documented assumptions (not fitted from historical data).

Estimated value of an opportunity = `monthlyVolumeMwh × proposedPriceBrlMwh × termMonths`
(0 when any input is missing).

## Growth metrics

| Metric | Formula | Notes / limitations |
|---|---|---|
| Lead conversion rate | leads created in period with status `CONVERTED` ÷ leads created in period | Cohort by creation date: a lead created in the period and converted later still counts as converted (status is read now). `null` when no leads. |
| Lead qualification rate | leads created in period that are `QUALIFIED` or `CONVERTED` ÷ leads created in period | Same cohort. |
| Win rate | won ÷ (won + lost), counting opportunities **closed** (`closedAt`) inside the period | Open deals excluded. `null` when nothing closed. |
| Sales cycle | average and median of `closedAt − createdAt` in days for opportunities won in the period | Rounded to 0.1 day. |
| Pipeline value | Σ estimated value of open opportunities (unweighted) and Σ value × stage probability (weighted), plus per-stage breakdown | Snapshot "now", not period-bound. |
| CAC | Σ marketing spend with `competence` inside the period ÷ new customers | New customers = customers **created** in the period ∪ customers whose **first** won opportunity closed in the period. Marketing spend is synthetic seed data (`marketing_spend`); sales salaries are not included, so this is a marketing-only CAC. `null` when 0 new customers. |
| Churn rate (period) | customers with `churnedAt` in period ÷ customers active at period start (`createdAt < from` and not churned before `from`) | |
| Monthly churn rate | period churn rate ÷ number of months in the period | Linear split, not compounded. |
| ARPA (monthly) | Σ non-cancelled invoice amount with competence in the period ÷ number of distinct (customer, competence) pairs billed | Revenue = invoiced (accrual), not cash received. |
| LTV | ARPA × gross margin × expected lifetime; lifetime = 1 ÷ monthly churn, capped at 120 months | Gross margin is `GROSS_MARGIN_PCT` (default 0.15), a **configured assumption** for energy trading, not derived from cost data. When monthly churn is 0 the 120-month cap applies. |
| LTV/CAC | LTV ÷ CAC | `null` when either is `null`. |
| NRR | Σ end-month revenue of the cohort ÷ Σ start-month revenue of the cohort | Cohort = customers invoiced in `startCompetence`. `endCompetence = min(last closed competence, competence(to))`, `startCompetence = endCompetence − 12 months`. A competence is "closed" when competence month + 1 month + 28 days ≤ today (leaves room for billing). New customers are excluded from both sides. |
| GRR | Σ min(end, start) per cohort customer ÷ Σ start revenue | Expansion capped at the starting value; churned customers contribute 0. |
| Revenue forecast | per future month (starting next month): recurring + weighted pipeline | Recurring = active `SALE` contracts (projection) × monthly volume × price while the month is inside `[startDate, endDate]`. Pipeline = open opportunities × stage probability × monthly value, from `startDate` (or today + 2 months when absent) for `termMonths` (default 12). `GET /growth/revenue-forecast?months=1..24` (default 6; also embedded in `/growth/metrics`). No seasonality, no price indexation (IPCA/IGP-M), no PLD exposure. |

### Caching

Growth metrics, revenue forecast and CX health/churn lists are cached in Redis per tenant
(`cache:growth:{orgId}:{generation}:{key}`, TTL `GROWTH_CACHE_TTL_SECONDS`, default 300 s). Any
write that can change them (opportunity create/update/move, lead/customer writes, consumed events)
increments the tenant generation, which invalidates every cached entry of that tenant at once.
Responses carry `X-Cache: HIT|MISS`; Prometheus counter `commercial_cache_requests_total{cache,result}`.

## Pipeline conversion (`GET /pipeline/conversion`)

Opportunities created in the period (default: last 12 months). For each open stage: how many reached
it (from stage history; reaching a later stage implies passing the earlier ones), conversion to the
next stage, and average days spent in the stage (consecutive history entries). Owner-scoped for
representatives.

## Lead score (0–100)

Sum of: estimated monthly volume (≥2000 MWh 35, ≥1000 28, ≥500 20, ≥200 12, else 5) + current
distributor bill (≥R$500k 20, ≥100k 14, ≥30k 8, else 3) + source (INDICACAO 15, PARCEIRO 12, INBOUND 10,
EVENTO 8, OUTBOUND 5) + segment (INDUSTRIA 15, AGRO 12, SERVICOS 10, SAUDE 10, VAREJO 8, other 5) +
completeness (CNPJ, e-mail, phone: 5 each). Capped at 100. Heuristic weights, not a trained model.

## Customer health score (0–100)

Weighted average of components, each 0–100:

| Component | Weight | Rule |
|---|---|---|
| Payment | 0.35 | on-time ÷ (on-time + late) × 100 (70 if nothing paid yet), −15 per overdue invoice, −10 if a payment failed in the last 90 days, clamped to 0–100. No financial snapshot → 70. |
| Satisfaction | 0.25 | average NPS/CSAT score (0–10) of the last 12 months × 10. No surveys → 70. |
| Support | 0.15 | 100 − 25 per SLA-breached ticket − 10 per at-risk ticket (tickets opened in the last 180 days), min 0. |
| Engagement | 0.15 | days since last activity: ≤30 → 100, ≤90 → 75, ≤180 → 45, else 15; never → 30. |
| Consumption | 0.10 | absolute deviation of measured vs contracted volume: ≤10% → 100, ≤20% → 70, ≤35% → 40, else 10. **Not available today** (no measurement events are consumed yet): the component is reported with `score: null` and its weight is redistributed proportionally across the other four. |

Bands: `HEALTHY` ≥ 70, `ATTENTION` ≥ 40, `AT_RISK` < 40. Every response lists the components with
their score, weight and an explanation.

## Churn risk

Additive score of explained factors:

| Code | Points | Condition |
|---|---|---|
| OVERDUE_INVOICES | 30 | ≥ 1 overdue invoice (amount shown) |
| LATE_PAYMENTS | 15 | ≥ 3 paid invoices and > 30% paid late |
| FAILED_PAYMENT | 10 | payment failure in the last 90 days |
| DETRACTOR | 15 | latest NPS ≤ 6 |
| SLA_BREACHES | 10 | ≥ 2 SLA breaches in 180 days |
| LOW_ENGAGEMENT | 10 | no activity for > 90 days (or never) |
| CONTRACT_EXPIRING | 20 | active SALE contract ends in ≤ 120 days and there is no open opportunity for the customer |
| LOW_HEALTH_SCORE | 10 | health score < 40 |

Level: `HIGH` ≥ 50, `MEDIUM` ≥ 25, else `LOW`. Rule-based, not a predictive model; weights are
assumptions to be calibrated once real churn outcomes exist.

## Support SLA

SLA hours by priority: LOW 72, MEDIUM 48, HIGH 24, CRITICAL 8. Due = `openedAt + slaHours`.
Open tickets: `BREACHED` after due, `AT_RISK` when less than 25% of the SLA window remains, else
`ON_TRACK`. Resolved tickets: `MET` when resolved by due, else `BREACHED`. Calendar hours (no
business-hours calendar).

## NPS / CSAT

NPS = %promoters (9–10) − %detractors (0–6), integer −100..100, over NPS surveys answered in the
period. CSAT = average score (0–10) and % of answers ≥ 7.

## Financial snapshot (projection)

Per customer, rebuilt from the invoice projection on every financial event: open amount, overdue
count/amount, on-time vs late payment counts (late = paid after due date), last payment and last
failed payment timestamps. Payment status depends entirely on `financial.*` events; if
financial-service does not publish them, health/churn fall back to seed data.

## Known limitations

- Renewal and re-opened opportunities: an already-published `commercial.opportunity.won.v1` is not
  retracted when a manager re-opens a signed deal.
- Monetary values ignore taxes (ICMS/PIS/COFINS) and price indexation.
- Consumption deviation is not computed (no measurement source).
- All weights and thresholds are configuration-free constants in code; change requires a deploy.
