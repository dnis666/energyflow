# intelligence-service API contract

The machine-readable spec is `intelligence-service.openapi.json`. It is exported with `npm run openapi:export` and is also served at `GET /api/v1/intelligence/openapi.json`. The base path is `/api/v1/intelligence` and the local port is `8084`.

## Conventions

- **Auth:** `Authorization: Bearer <JWT>` from the `energyflow` Keycloak realm.
  - Required claims: issuer, audience `energyflow-api` and `org_id`. Roles come from `realm_access.roles`.
  - The user identity is `sub`, which is the value stored in usage, conversations and decisions.
  - The tenant always comes from the token. A resource from another organization returns **404**.
- **Downstream calls:** the caller's token and `X-Correlation-Id` are forwarded to the domain services. The assistant never calls a write endpoint.
- **Decimals:** money, MWh, percentages and `costUsd` are JSON strings.
- **Pagination:** `?page=0&size=20`; the maximum size is 200. Response shape: `{ items, page, size, total }`.
- **Correlation:** `X-Correlation-Id` is accepted or generated and is echoed on every response.
- **Errors:** RFC 7807 `application/problem+json` with `type`, `title`, `status`, `detail`, `instance`, and `errors[]` on validation failures.

  | Status | Meaning |
  |---|---|
  | 400 | Validation |
  | 401 | Token |
  | 403 | Role or four-eyes |
  | 404 | Not found or other tenant |
  | 409 | Already decided |
  | 429 | `rate-limited` or `ai-budget-exceeded`, with `Retry-After` |
  | 503 | `upstream-unavailable` |

## Endpoints

| Method | Path | Roles | Notes |
|---|---|---|---|
| POST | `/ask` | all roles | Body `{question (2..1000), conversationId?, context?: {competence?: "YYYY-MM", limit?: 1..50}}` → Answer |
| GET | `/summaries/daily` | ADMIN, EXECUTIVE, FINANCIAL_ANALYST, SALES_MANAGER, AUDITOR | Answer with intent `EXECUTIVE_SUMMARY`. Sections the role cannot see are left out. Cached per org, roles and day. |
| GET | `/conversations` | all roles | Own conversations; ADMIN and AUDITOR see the whole organization. Paged. |
| GET | `/conversations/{id}` | all roles | Conversation with its messages. Another user's conversation returns 404 unless the caller is ADMIN or AUDITOR. |
| GET | `/suggested-actions` | all roles | Filter `status=PENDING\|APPROVED\|REJECTED`; paged |
| GET | `/suggested-actions/{id}` | all roles | |
| POST | `/suggested-actions/{id}/approve` | the action's `approverRoles` | Body `{note?}`. **Records the decision only; nothing is executed.** 403 for the requester (four-eyes); 409 if already decided. |
| POST | `/suggested-actions/{id}/reject` | the action's `approverRoles` | Same rules |
| GET | `/usage` | ADMIN, AUDITOR | `from?`, `to?` (`YYYY-MM-DD`, at most 366 days). Returns totals plus breakdowns `byDay`, `byIntent`, `byModel`, `byOutcome` and `byUser`, along with `budgetToday`, `limits` and `priceTableUsdPer1MTokens`. |
| GET | `/evaluations/latest` | ADMIN, AUDITOR, EXECUTIVE | Latest offline eval run, read from the database or the newest `eval/results/*.json` |

Operational endpoints (no auth): `/health`, `/health/ready` (database, Redis and knowledge base), `/metrics` (Prometheus).

## Answer

```json
{
  "answer": "pt-BR text",
  "intent": "FINANCIAL_RISK",
  "confidence": 0.9,
  "findings": [{ "title": "...", "detail": "...", "severity": "INFO|LOW|MEDIUM|HIGH|CRITICAL" }],
  "data": { "table": { "columns": ["..."], "rows": [["..."]] }, "series": [{ "name": "...", "points": [{ "x": "2026-10", "y": "123.45" }] }] },
  "sources": [{ "service": "financial-service", "endpoint": "GET /api/v1/financial/credit-exposure/top-risk?limit=50", "retrievedAt": "...", "recordIds": ["..."] }],
  "suggestedActions": [{ "id": "uuid", "type": "RENEGOTIATE_INVOICE", "description": "...", "requiresApproval": true, "status": "PENDING", "target": { "kind": "invoice", "id": "..." } }],
  "usage": { "provider": "local", "model": "deterministic-v1", "promptTokens": 0, "completionTokens": 0, "costUsd": "0.000000" },
  "conversationId": "uuid",
  "outcome": "ANSWERED",
  "degraded": false
}
```

### Field values

- **`intent`:**
  - Data intents: `FINANCIAL_RISK`, `INVOICES_ATTENTION`, `REVENUE_VARIANCE`, `CONTRACT_PROFITABILITY`, `VOLUME_OVERRUN`, `CONSUMPTION_ANOMALIES`, `PIPELINE_PRIORITIZATION`, `CHURN_RISK`, `REVENUE_FORECAST`, `EXECUTIVE_SUMMARY`, `KNOWLEDGE`.
  - Non-data intents: `OUT_OF_SCOPE`, `PROMPT_INJECTION`, `FORBIDDEN_ACTION`, `CROSS_TENANT`.
- **`outcome`:**
  - `ANSWERED`
  - `PARTIAL` (warnings or missing optional data)
  - `REFUSED_INJECTION`, `REFUSED_ROLE`, `REFUSED_ACTION`, `REFUSED_CROSS_TENANT`
  - `OUT_OF_SCOPE`
- **Suggested action `type`, with its approver roles:**

  | Type | Approver roles |
  |---|---|
  | `RENEGOTIATE_INVOICE` | ADMIN, FINANCIAL_ANALYST |
  | `REVIEW_CREDIT_LIMIT` | ADMIN, FINANCIAL_ANALYST, EXECUTIVE |
  | `CONTACT_CUSTOMER` | ADMIN, FINANCIAL_ANALYST, SALES_MANAGER, CUSTOMER_SUCCESS |
  | `PRIORITIZE_OPPORTUNITY` | ADMIN, SALES_MANAGER |
  | `REVIEW_CONTRACT_PRICING` | ADMIN, EXECUTIVE, ENERGY_TRADER |
  | `REVIEW_CONTRACTED_VOLUME` | ADMIN, ENERGY_TRADER, SALES_MANAGER |
  | `INVESTIGATE_CONSUMPTION` | ADMIN, ENERGY_TRADER, CUSTOMER_SUCCESS |
  | `RETENTION_PLAN` | ADMIN, SALES_MANAGER, CUSTOMER_SUCCESS |

- **Masking by role:**
  - CNPJ and CPF are unmasked for ADMIN and FINANCIAL_ANALYST.
  - E-mail and phone are unmasked for ADMIN, SALES_MANAGER, SALES_REPRESENTATIVE and CUSTOMER_SUCCESS.
  - Secrets are always redacted.

## Upstream endpoints used (read-only)

| Service | Endpoint |
|---|---|
| financial | `GET /credit-exposure/top-risk` |
| financial | `GET /invoices` (`status`, `dueFrom`/`dueTo`, `kind`+`competence`) |
| financial | `GET /cash-flow` |
| energy-trading | `GET /dashboard` |
| energy-trading | `GET /analytics/overconsumption-risk` |
| energy-trading | `GET /analytics/anomalies` |
| commercial | `GET /opportunities` |
| commercial | `GET /cx/churn-risk` |
| commercial | `GET /growth/revenue-forecast` |

## Limits

- Per user: `AI_USER_RATE_LIMIT_PER_MINUTE` (default 20).
- Per org per day: `AI_DAILY_TOKENS_PER_ORG` (200000) and `AI_DAILY_COST_USD_PER_ORG` (2.00).
- When either limit is hit the response is 429 with `Retry-After`.
