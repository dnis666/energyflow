# ADR 0006 — Thin Nginx gateway; services validate JWTs themselves

Status: accepted · 2026-12-04

## Decision
The gateway routes, rate-limits, sets security headers and correlation ids. It does not
validate tokens. Each service is a resource server (zero trust inside the cluster), and
NetworkPolicies restrict which pods can reach which service.

## Consequences
- + No single component whose bypass grants access.
- − Token validation cost per service (JWKS cached in memory, negligible).
- A managed API gateway (AWS API Gateway / Kong) can replace Nginx without changing services.
