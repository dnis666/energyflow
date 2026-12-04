# ADR 0001 — Polyglot services, one per bounded context

Status: accepted · 2026-12-04

## Context
The project must demonstrate Kotlin, Java and Node.js on realistic business logic. Splitting
by technology alone would create artificial seams.

## Decision
Four services, each aligned with a bounded context that has its own language, data and
release cadence: financial (Kotlin), energy trading (Java), commercial (NestJS),
intelligence (NestJS). Each owns its database. No shared domain library; only event
schemas (`packages/event-contracts`) and API contracts are shared.

## Consequences
- + Clear ownership; financial invariants live in one place.
- + Each runtime is used where its ecosystem fits (JPA + BigDecimal for money, Prisma + Redis for CRM read models).
- − Four build toolchains, duplicated cross-cutting code (auth, outbox) in two ecosystems.
- − Eventual consistency between contexts must be designed and tested explicitly.
- Rejected: a modular monolith would be simpler to operate and is the better choice for a real company of this size; we accept the operational cost here because exercising distributed-system concerns is an explicit goal.
