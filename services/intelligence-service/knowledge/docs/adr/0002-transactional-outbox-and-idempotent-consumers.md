# ADR 0002 — Transactional outbox + idempotent consumers instead of distributed transactions

Status: accepted · 2026-12-04

## Context
Approving a contract must create billing obligations in another service; issuing an invoice
must notify CRM. Two-phase commit across Postgres and Kafka is not available/desirable.

## Decision
Producers write an `outbox` row in the same local transaction as the state change. A relay
polls (`FOR UPDATE SKIP LOCKED`), publishes with the aggregate id as key, and marks the row
sent. Consumers insert `processed_events(event_id)` in the same transaction as their side
effect; a unique violation means "already processed". Business-level uniqueness (e.g. one
invoice per contract+competence) is enforced with DB constraints as a second line of defence.

## Consequences
- + At-least-once delivery with effectively-once side effects.
- + Events survive broker outages (outbox backlog drains later; alert `OutboxBacklog`).
- − Polling adds latency (bounded by the relay interval) and DB load; CDC (Debezium) would remove polling at the cost of another moving part.
- − Ordering is only guaranteed per key (aggregate), which is what consumers rely on.
