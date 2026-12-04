# ADR 0003 — Choreography for lead-to-cash, explicit compensations

Status: accepted · 2026-12-04

## Decision
The lead → contract → billing → payment flow is a choreographed saga: each context reacts to
the previous context's event. Compensations are business events, not technical rollbacks:
`energy.contract.terminated.v1` cancels pending billing; cancelling an invoice posts a
reversal journal entry; a failed payment emits `financial.payment.failed.v1` and leaves the
invoice open.

## Why not an orchestrator
Every step already has a natural owner and a human decision point (approval, measurement
closing). An orchestrator service would own no data and would need to model long waits
(days to months). If the flow gains automated multi-step steps without human gates, revisit
with a workflow engine (e.g. Temporal).

## Consequences
- Observability relies on the correlation id propagated through HTTP headers and Kafka headers.
- An end-to-end test (`tests/e2e`) asserts the eventual outcome of the whole chain.
