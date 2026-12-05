# EnergyFlow Web

Angular front end for EnergyFlow: energy trading, finance, commercial and AI-assistant workspaces.
All data comes from the platform services. The UI never invents numbers. When an endpoint is missing or down, the page shows an explicit error state ("endpoint indisponível" / "serviço indisponível") with the correlation id.

## Stack

| | Version |
|---|---|
| Angular (standalone, zoneless, Signals, `rxResource`, lazy routes, Reactive Forms) | 22.3 |
| Angular Material + CDK (density -3, themed from design tokens) | 22.3.2 |
| angular-oauth2-oidc (Authorization Code + PKCE) | 22.0.2 |
| ECharts + ngx-echarts (ECharts is lazy-loaded) | 6.1 / 22.0 |
| lucide (icons), IBM Plex Sans / Mono via @fontsource | 1.87 |
| Playwright + @axe-core/playwright | 1.65 / 4.14 |
| angular-eslint | 22.8 |

Design tokens live in [`packages/design-tokens`](../../packages/design-tokens): a typed TS export (`src/index.ts`) and generated CSS custom properties (`css/tokens.css`, `--ef-*`). Light and dark schemes are selected with `data-theme` on `<html>`.

## Run

Prerequisites: the stack from the repository root is up (Keycloak on `:8180`, gateway on `:8080`, services).

```bash
cd apps/web
npm install
npm start            # http://localhost:4300, /api proxied to the gateway (:8080)
npm run start:direct # /api/v1/{financial,energy,commercial,intelligence} straight to :8081-8084
npm run build        # production build -> dist/web
npm run lint
npm run tokens       # regenerate packages/design-tokens/css/tokens.css after editing src/index.ts
```

Sign in through Keycloak (realm `energyflow`, client `energyflow-web`) with a demo user: `admin`, `executivo`, `financeiro`, `trader`, `gerente.vendas`, `vendedor`, `cs`, `auditor` (a second tenant: `admin.vertice`, `financeiro.vertice`). The local-only password is `energyflow-demo`.

Proxy variables (`proxy.conf.mjs`): `EF_API_PROXY=gateway|direct`, `EF_GATEWAY_URL`, `EF_FINANCIAL_URL`, `EF_ENERGY_URL`, `EF_COMMERCIAL_URL`, `EF_INTELLIGENCE_URL`.
Runtime config: `src/app/core/config/app-config.ts`. It can be overridden with `window.__EF_CONFIG__` (issuer, clientId, apiBase).

## Tests

```bash
npm run e2e:install   # once: Chromium for Playwright
npm run e2e           # starts/reuses ng serve on :4300
EF_SKIP_WEBSERVER=1 npm run e2e   # against an already running server (EF_WEB_URL)
```

`e2e/smoke.spec.ts` covers three things:

- It logs in through the real Keycloak form.
- It visits every route in light and dark themes, plus one contract, one invoice and one customer detail. Their ids are read from the API.
- It asks the assistant one question and checks that the answer renders with source chips.

The smoke test fails on:

- uncaught page errors
- console errors
- serious or critical axe violations (WCAG 2.0/2.1 A and AA)

Outputs:

- Screenshots: `e2e/screenshots/{light,dark}/`.
- Reports: `e2e/screenshots/axe-{light,dark}.json`. Each one holds the axe violations and the API responses with status ≥ 400 seen on each route.

Fallbacks:

- If Keycloak is not reachable, every test is **skipped**; the run does not fail (`e2e/global-setup.ts`).
- If a service is down, the page shows its error state and the run still passes. The HTTP failures are listed in the report.

`e2e/dev-shots.spec.ts` is a developer helper:

```bash
EF_SHOTS="/executivo,/energia/dashboard" EF_USER=admin EF_THEME=dark npx playwright test dev-shots
```

## Routes

| Route | Page | Access (UX only; the backend is authoritative) |
|---|---|---|
| `/executivo` | Executive overview: energy KPIs, financial KPIs, growth KPIs, assistant alerts | ADMIN, EXECUTIVE, AUDITOR |
| `/energia/dashboard` | Energy dashboard: balance, result, PLD, positions, expiring contracts, deviations, settlements | energy roles |
| `/energia/contratos`, `/energia/contratos/:id` | Contracts list (server filters) and detail. Detail actions: submit, approve, reject, renew, terminate, price adjustment. Detail panels: consumption, profitability, revisions/amendments, audit | energy roles (writes: ADMIN, ENERGY_TRADER) |
| `/energia/consumo` | Contracted vs consumed, band deviations, anomalies, overconsumption risk | energy roles |
| `/financeiro/dashboard` | Financial KPIs, revenue/receipts, aging, top credit risk | financial roles |
| `/financeiro/faturas`, `/financeiro/faturas/:id` | Invoices list and detail; issue invoice | financial roles (writes: ADMIN, FINANCIAL_ANALYST) |
| `/financeiro/contas-a-receber` | Aging, overdue, installments | financial roles |
| `/financeiro/contas-a-pagar` | Payables | financial roles |
| `/financeiro/fluxo-de-caixa` | Realized and projected cash flow | financial roles |
| `/financeiro/conciliacao` | Bank reconciliation | financial roles |
| `/comercial/crm`, `/comercial/crm/clientes/:id` | Leads, customers, customer 360 timeline | commercial roles |
| `/comercial/pipeline` | Kanban (CDK drag-drop) with column totals. Moves are optimistic and roll back on 409/422 | commercial roles |
| `/comercial/growth` | Conversion, win rate, CAC, LTV, churn, NRR, forecast | growth roles |
| `/comercial/customer-experience` | Tickets, SLA, NPS/CSAT, churn risk, renewals | CX roles |
| `/inteligencia/assistente` | AI chat: conversation history, example questions, optional competence. Each answer is rendered structurally: findings, table with links to records, series chart, citations, source chips, suggested actions marked "requer aprovação", usage | all roles |
| `/inteligencia/relatorios` | Daily executive summary, suggested actions with four-eyes approve/reject, model usage and budget, latest evaluation run | all roles. Summary: ADMIN, EXECUTIVE, FINANCIAL_ANALYST, SALES_MANAGER, AUDITOR. Usage/evaluation: ADMIN, AUDITOR |
| `/admin/auditoria` | Audit log | ADMIN, AUDITOR |
| `/admin/usuarios`, `/admin/organizacao` | Users and organization (read); organization edit | read: ADMIN, EXECUTIVE, AUDITOR; edit: ADMIN |

The role matrix lives in `src/app/core/auth/roles.ts`. It mirrors each service's `permissions` file.

## Structure

```
src/app/
  core/
    api/      typed clients per service (api-client: list/item/post/put/patch, Idempotency-Key helper)
    auth/     OIDC, roles, access guard
    config/
    format/   pt-BR decimal-string formatting, chart formatters
    http/     interceptor: bearer + X-Correlation-Id; RFC 7807 -> ApiError
    nav/
    theme/
  shared/ui/  page header, KPI tile, data table, chart panel, async states, drawer, confirm, toast, status badge, icon
  layout/     shell (sidebar, topbar), home redirect, access-denied, not-found
  features/   executive, energy, financial, commercial, intelligence, admin
e2e/          Playwright smoke + axe, screenshots
```

## Design decisions

- **Money and quantities are strings end to end.** Values are formatted from the decimal string with BigInt half-even rounding (`core/format/format.ts`), for example `R$ 1.234,56`, `1.234,567 MWh`, `out/2026`, `dd/MM/yyyy` (America/Sao_Paulo). Charts and compact KPI values (`R$ 29,4 mi`) are the only places that parse to numbers, and only for display. The exact value is shown on hover. The client does no financial arithmetic.
- **Each panel has its own state.** Every resource renders loading (skeleton), empty, error or success independently, so one failing service does not blank a dashboard.
  - Errors show the RFC 7807 title/detail, a retry button and the copyable correlation id.
  - A 404 on a collection is labelled "endpoint indisponível". Network errors and 502/503/504 are labelled "serviço indisponível".
  - Dependent panels use a compact error style.
- **HTTP conventions** (from CONTRIBUTING.md):
  - Every request carries a bearer token and `X-Correlation-Id`.
  - Financial mutations carry an `Idempotency-Key`.
  - Lists use `{items,page,size,total}` with server-side paging and sorting.
- **Visual language.**
  - Chrome: graphite/navy. Content surfaces: white (dark: graphite). Accent: a restrained emerald.
  - Type: IBM Plex Sans with tabular numerals. Tables are dense, with sticky headers.
  - No gradients, glass effects or emoji.
  - The theme toggle is persisted (`ef-theme`) and defaults to `prefers-color-scheme`. It is applied before first paint to avoid a flash.
  - Charts are themed from the same tokens.
- **Assistant safety in the UI.**
  - Answer text is rendered as text, never as HTML; only `**bold**` and line breaks are interpreted.
  - Suggested actions are shown as proposals. Approval only records a decision, and the UI offers it only to a different user holding one of the action's `approverRoles`. The backend enforces the same rule.
- **Accessibility.**
  - Skip link, focus-visible rings and keyboard-operable table rows.
  - The drawer traps focus and closes on Esc. Charts carry `aria-label`.
  - Live regions for chat and toasts. Respects `prefers-reduced-motion`.
  - Axe runs on every route in the smoke test.
