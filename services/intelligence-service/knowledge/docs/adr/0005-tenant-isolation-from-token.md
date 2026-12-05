# ADR 0005 — Tenant isolation derived from the token, shared schema

Status: accepted · 2026-12-04

## Decision
Every row carries `org_id`. The tenant is taken only from the validated JWT claim `org_id`;
request bodies and paths never select the tenant. Repositories require the tenant id as a
parameter (Spring) or go through a tenant-scoped Prisma client extension (Nest). A foreign
tenant's resource returns 404. Cross-tenant tests exist in every service.

## Alternatives
- Schema/database per tenant: stronger isolation, heavier operations and migrations for 10 tenants. Postgres Row-Level Security is a good next step (defence in depth) and is listed in the roadmap.
