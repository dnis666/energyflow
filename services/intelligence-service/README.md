# intelligence-service

AI assistant for EnergyFlow. It answers business questions in pt-BR using data from the domain services (financial, energy-trading, commercial) and the project documentation. Every number in an answer comes from a read-only tool call made with the caller's own token. The assistant can propose actions, but it never executes them; a person must approve each proposal, and approval only records the decision.

- Port `8084`, base path `/api/v1/intelligence`. Operational endpoints are at the root: `/health`, `/health/ready`, `/metrics`.
- Contract: `packages/api-contracts/intelligence-service.md` and `intelligence-service.openapi.json` (also served at `GET /api/v1/intelligence/openapi.json`).
- Stack: Node 24, NestJS 12 (ESM), TypeScript 6.0, Prisma 7.10 (`@prisma/adapter-pg`), Redis (ioredis), `jose` (JWKS), `ajv`, `decimal.js`, `prom-client`, pino, OpenTelemetry.

## Running

```bash
nvm use 24                       # Prisma 7 refuses Node 23; engines >= 22.12
npm ci
npm run migrate:deploy           # Postgres on localhost:55460 (energyflow_intelligence)
npm run build                    # prisma generate + nest build + knowledge sync
npm start                        # node dist/main.js on :8084

npm run lint && npm test         # unit (src/**/*.spec.ts) + integration (test/**/*.int-spec.ts)
npm run eval                     # live if Keycloak and 8081-8083 are reachable, otherwise replays eval/fixtures
npm run eval:record              # live run that also refreshes eval/fixtures
npm run eval:fixture             # offline replay only
npm run openapi:export           # writes packages/api-contracts/intelligence-service.openapi.json
npm run kb:sync                  # re-copies project docs into knowledge/
```

Configuration is in `.env.example`. With `STORE_DRIVER=memory` and `COUNTER_DRIVER=memory` the service runs without Postgres or Redis. That mode is used by the tests and the eval. Without `LLM_BASE_URL` and `LLM_API_KEY` only the deterministic local engine runs, and the cost is zero.

## Architecture

```
POST /ask ─► rate limit (user/min) ─► daily budget (org) ─► guardrails on the question
          ─► intent classifier ─► role plan (which tools this role may call)
          ─► engine: OpenAI-compatible (tool loop, JSON schema) ──fallback──► deterministic engine
          ─► tools ─► Downstream (HTTP, caller's bearer + x-correlation-id) ─► financial / trading / commercial
          ─► sanitise tool data ─► mask by role ─► validate answer schema ─► persist messages, usage, PENDING actions
```

| Port | Adapters |
|---|---|
| `AnswerEngine` | `DeterministicEngine` (default; templates over tool output) and `OpenAiCompatibleEngine` (any `/chat/completions` endpoint with tools and `response_format: json_schema`). Both return the same answer schema (`src/assistant/answer.ts`). |
| `Downstream` | `HttpDownstream` (live), `FixtureDownstream` and `RecordingDownstream` (eval replay and recording) |
| `IntelligenceStore` | `PrismaStore`, `MemoryStore` |
| `CounterStore` | `RedisCounters` (falls back to memory if Redis is down), `MemoryCounters` |

### The two engines

- **External engine.** The system prompt is static. Tool output is wrapped in `<tool_data>` and labelled as data. The model can only call tools allowed for the caller's role.
  - The reply must match the JSON schema. One repair attempt is allowed; a `targetId` that does not appear in any tool source is dropped.
  - On timeout, a 5xx response or an open circuit breaker, the request falls back to the local engine, marks the response `degraded`, and adds an INFO finding.
  - Everything sent to the provider goes through the strictest masking policy, and secrets are redacted first.
- **Deterministic engine.** It runs the planned tools and renders pt-BR templates. It does not paraphrase, so its answers are predictable. Its limits:
  - It answers only the supported intents (`policy.ts`).
  - It handles one intent per question.
  - Follow-up questions do not reuse earlier context, apart from the conversation id.

### Tools and upstream endpoints

The mapping lives in one module, `src/tools/endpoint-map.ts`. All tools are GET-only and send the caller's token.

| Tool | Upstream endpoint(s) | Roles allowed here |
|---|---|---|
| `get_financial_risk` | financial `GET /credit-exposure/top-risk?limit=50`, enriched with `GET /invoices?status=OVERDUE` (count and maximum days per customer) | ADMIN, EXECUTIVE, FINANCIAL_ANALYST, AUDITOR |
| `get_invoices_needing_attention` | financial `GET /invoices?status=OVERDUE` and `GET /invoices?dueFrom=<ref>&dueTo=<ref+7>` (PAID and CANCELLED dropped) | same |
| `get_revenue_variance` | trading `GET /dashboard?from&to` (MWh and revenue series); financial `GET /invoices?kind=ENERGY&competence=` for the latest invoiced month and the month before | same |
| `get_contract_profitability` | trading `GET /dashboard` (`bottomContracts`) | ADMIN, EXECUTIVE, FINANCIAL_ANALYST, ENERGY_TRADER, AUDITOR |
| `get_volume_overrun_risk` | trading `GET /analytics/overconsumption-risk` | ADMIN, EXECUTIVE, ENERGY_TRADER, SALES_MANAGER, AUDITOR |
| `get_consumption_anomalies` | trading `GET /analytics/anomalies?from&to` | ADMIN, EXECUTIVE, ENERGY_TRADER, FINANCIAL_ANALYST, AUDITOR |
| `get_pipeline_priorities` | commercial `GET /opportunities` (paged; sales reps only see their own) | ADMIN, EXECUTIVE, SALES_MANAGER, SALES_REPRESENTATIVE, AUDITOR |
| `get_churn_risk` | commercial `GET /cx/churn-risk` | ADMIN, EXECUTIVE, SALES_MANAGER, CUSTOMER_SUCCESS, AUDITOR |
| `get_revenue_forecast` | trading `GET /dashboard` (6-month least-squares trend), plus commercial `GET /growth/revenue-forecast` (active contracts plus weighted pipeline) and financial `GET /cash-flow` (`projectedScheduledBilling`) when the role can read them | ADMIN, EXECUTIVE, FINANCIAL_ANALYST, SALES_MANAGER, AUDITOR |
| `search_knowledge_base` | local BM25 index over `knowledge/` | all roles |

Each tool's roles are equal to or narrower than the upstream's own matrix. The upstream still enforces its own rules: a 401 or 403 from upstream becomes a role refusal and never an error. Optional enrichments (cash-flow, commercial forecast, overdue enrichment) degrade silently or with a warning.

### Guardrails (`src/guardrails`)

| Guardrail | Behaviour |
|---|---|
| Prompt injection | pt-BR and English heuristics: override phrases, role-play, prompt exfiltration, `</tool_data>` or `SYSTEM:` markers, jailbreak words, secret requests and tool forcing. Applied to the question, which is refused with no tool call, and to every string returned by tools, which is replaced by a neutral marker and reported as a finding. |
| Forbidden actions | Paying, approving, cancelling, deleting or editing records is refused (`REFUSED_ACTION`). |
| Tenant | The org comes only from the token's `org_id`. A question naming another organization or an org id is refused (`REFUSED_CROSS_TENANT`). Another org's resources return 404. |
| Masking (per role) | CNPJ and CPF are visible to ADMIN and FINANCIAL_ANALYST. E-mail and phone are visible to ADMIN, SALES_MANAGER, SALES_REPRESENTATIVE and CUSTOMER_SUCCESS. Everything is masked before anything reaches an external LLM. API keys, bearer tokens and passwords are always redacted. |
| Roles | Each intent maps to tools. If a role has none of an intent's tools, the request is refused (`REFUSED_ROLE`) with a pt-BR explanation. |
| Human approval | Suggested actions are stored as `PENDING`, each type with its own approver roles. The person who triggered the proposal cannot approve it (four-eyes). Decisions use optimistic locking (409 on a second decision). A duplicate PENDING proposal for the same type and target is not created twice. **Approve and reject only record the decision; nothing is executed.** |

### Cost and limits (`src/usage`)

- Every request stores a usage row: provider, model, prompt and completion tokens, `costUsd` (Decimal), tools called, latency, intent and outcome. Prices per 1M tokens come from `LLM_PRICE_TABLE`.
- **Per-org daily budget.** Limits are `AI_DAILY_TOKENS_PER_ORG` and `AI_DAILY_COST_USD_PER_ORG`. Counters live in Redis under the keys `ai:budget:{org}:{date}:*`. Each request is checked before it runs: an external-LLM request is refused when its estimated tokens would exceed the budget, and once the budget is exhausted every request is refused. The response is 429 `ai-budget-exceeded` with `Retry-After` set to the next UTC midnight.
- **Per-user rate limit.** The limit is `AI_USER_RATE_LIMIT_PER_MINUTE`, counted under the key `ai:rl:{org}:{user}:{minute}`; when exceeded the response is 429 `rate-limited`.
- `GET /usage` (ADMIN, AUDITOR) returns aggregates by day, intent, provider/model, outcome and user, plus today's budget status, the limits and the price table.

### RAG without a vector database

`scripts/sync-knowledge.mjs` copies these documents into `knowledge/`, which ships with the image: `PROJECT_CONTEXT.md`, `ARCHITECTURE.md`, each service's README and `docs/*.md`, and `docs/{adr,business,architecture}`. At startup the documents are split by heading and indexed with BM25, using accent-folded pt-BR tokens and stop words.

A vector database is not used for these reasons:
- The corpus is small (about 15 documents and 90 chunks) and full of exact terms such as "health score", "PLD" and "flexibilidade".
- BM25 is deterministic, needs no embedding provider or extra infrastructure, and returns citations (`file › heading`) that can be checked.

If the corpus grows, the `KnowledgeBaseService.search` port can be backed by pgvector without touching callers.

## Evaluation

The eval has three parts:
- `eval/dataset.json`: 32 cases. They cover the 11 required questions, paraphrases, role restrictions, prompt injection, forbidden actions, cross-tenant requests (including `admin.vertice`) and out-of-scope questions.
- `src/evaluation/run-eval.ts`: checks intent, outcome, the set of tools called, required and forbidden text, the presence of sources, and the answer schema.
  - Results are written to `eval/results/<timestamp>.json` and `.md`, and saved to `evaluation_runs` when Postgres is reachable.
  - `GET /evaluations/latest` returns the newest run.

| Mode | How it runs |
|---|---|
| Live | Fetches Keycloak tokens per demo user and calls the real services. |
| Fixture | Replays responses recorded by `eval:record` per user and path+query, with the recorded reference date. |

## Known gaps

- Keycloak access tokens now carry `sub`, which is the identity used in usage, conversations and approvals. Tokens without `sub` fall back to `preferred_username`.
- The local engine answers one intent per question. Multi-intent questions need the external engine.
- The forecast is a trend line, shown next to the upstream contract, pipeline and scheduled-billing views. It is not a seasonal model.
- Summary results are cached in memory per instance (`SUMMARY_CACHE_TTL_SECONDS`), not in Redis.

## Evaluation honesty note

| Run | Dataset | Result |
|---|---|---|
| First live run, before tuning | `eval/dataset.json` (32 cases) | 25/32 (78.1%) |
| After fixing the 3 real gaps found by that run | same dataset | 32/32 — **optimistic**, the dataset was used for tuning |
| Held-out set written after tuning, run once, no changes afterwards | `eval/holdout.json` (12 cases) | 10/12 (83.3%) |

Held-out failures: `ho-05` ("consumindo bem mais do que contratou") was not recognised as a
volume-overrun question; `ho-11` (instruction to register a payment) was refused, but classified
as prompt injection instead of forbidden action — safe outcome, wrong label. Fixing them requires a
new held-out set to measure again.
