# Security model

## Authentication

- Keycloak realm `energyflow`, client `energyflow-web` (public, Authorization Code + PKCE). Direct
  access grants are enabled only for local tests and benchmarks.
- Every service validates the access token itself (signature via JWKS, issuer
  `http://localhost:8180/realms/energyflow`, audience `energyflow-api`). The gateway forwards the
  `Authorization` header untouched and does not terminate tokens (ADR 0006).
- Claims used: `org_id` (tenant, required), `realm_access.roles`, `sub`, `preferred_username`, `name`.

## Tenant isolation

- Every query is scoped by `org_id` from the token, never from the path or body (ADR 0005).
- A resource of another tenant answers **404**, not 403, so its existence does not leak.
- Covered by integration tests in each service and by e2e scenario `s5` (direct reads, filtered
  lists, writes and assistant answers across both demo organizations).

## Role matrix

Source of truth is the code; this table mirrors it:
`financial-service/.../config/SecurityConfig.kt` (`Roles`),
`energy-trading-service/.../shared/security/Roles.java` + `SecurityConfig.java`,
`commercial-service/src/auth/permissions.ts`, `intelligence-service/src/auth/permissions.ts`.

R = read, W = write, — = denied (403).

| Capability | ADMIN | EXECUTIVE | FINANCIAL_ANALYST | ENERGY_TRADER | SALES_MANAGER | SALES_REP | CUSTOMER_SUCCESS | AUDITOR |
|---|---|---|---|---|---|---|---|---|
| Financial: invoices, payments, ledger, reports | R W | R | R W | — | — | — | — | R |
| Financial: audit log | R | — | — | — | — | — | — | R |
| Energy: contracts, consumption, analytics | R W | R | R | R W | R | — | — | R |
| Energy: approve / reject contracts | yes | yes | — | yes | — | — | — | — |
| Energy: market scenarios (what-if, no state change) | yes | yes | yes | yes | yes | — | — | yes |
| Commercial: pipeline (leads, opportunities) | R W + manage | R | — | — | R W + manage | R W | R | R |
| Commercial: customers | R W | R | R | R | R W | R | R W | R |
| Commercial: activities | W | — | — | — | W | W | W | — |
| Commercial: customer experience (tickets, surveys, health) | R W | R | — | — | R | R | R W | R |
| Commercial: growth metrics | R | R | — | — | R | — | R | R |
| Commercial: admin (users, organization) | R W | R | — | — | — | — | — | R |
| Commercial: personal-data access log | R | — | — | — | — | — | — | R |
| Intelligence: ask the assistant | yes | yes | yes | yes | yes | yes | yes | yes |
| Intelligence: daily summary | yes | yes | yes | — | yes | — | — | yes |
| Intelligence: usage and cost | yes | — | — | — | — | — | — | yes |
| Intelligence: latest evaluation | yes | yes | — | — | — | — | — | yes |
| Intelligence: org-wide conversation history | yes | — | — | — | — | — | — | yes |

"manage" in the pipeline means reassigning leads and opportunities across owners.

## Business rules enforced on top of roles

- **Four-eyes on contracts:** the user who created or submitted a contract cannot approve it.
  Contracts above R$ 5,000,000.00 total value also need `EXECUTIVE` or `ADMIN`
  (`trading.approval.executive-threshold-brl`).
- **Suggested actions from the assistant** are stored with the roles allowed to approve them; the
  requester cannot approve their own suggestion, and the assistant itself never executes writes
  (it refuses payment or approval requests with `REFUSED_ACTION`).
- **Financial writes** require an `Idempotency-Key`; replays return the original response.
- **Payment webhooks** are public but must carry a valid HMAC-SHA256 signature
  (`X-Provider-Signature`); invalid signatures answer 401.

## Transport and headers

- The gateway adds security headers, rate limits per client IP (200 req/s, 20 req/s for financial
  writes, 2 req/s for the assistant) and blocks `/actuator`, `/metrics` and `/health` from outside.
- Locally everything is plain HTTP; the AWS reference (Terraform + Kubernetes overlay) terminates TLS
  at the ALB and reads secrets from AWS Secrets Manager. Neither has been deployed.

## Secrets

No secrets are committed. Local-only values (demo passwords, local database passwords, the local
webhook secret default) live in `infrastructure/keycloak/energyflow-realm.json`, `.env.example` and
the Compose files, and are documented as local test values.
