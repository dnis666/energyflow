# api-gateway

Nginx edge for EnergyFlow. Routes by path prefix, adds security headers, propagates
`X-Correlation-Id` (generated from `$request_id` when absent), applies per-client rate
limits (stricter bucket for financial writes and AI requests) and hides service
internals (`/actuator`, `/metrics`, `/health`).

Authentication is **not** terminated here: each service validates the JWT itself, so a
bypass of the gateway does not bypass authorization.

| Prefix | Upstream |
|---|---|
| `/api/v1/financial/` | financial-service:8081 |
| `/api/v1/energy/` | energy-trading-service:8082 |
| `/api/v1/commercial/` | commercial-service:8083 |
| `/api/v1/intelligence/` | intelligence-service:8084 |
| `/` | web (static Angular build) |

Upstreams are templated (`*_UPSTREAM` env vars) so the same image runs in Compose, on
the host (`host.docker.internal:808x`) and in Kubernetes.
