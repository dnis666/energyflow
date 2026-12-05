# ADR 0004 — Immutable double-entry ledger as the financial source of truth

Status: accepted · 2026-12-04

## Decision
All financial facts are posted as balanced journal entries. Balance is checked in the domain
and by a deferred constraint trigger in Postgres; ledger tables reject UPDATE/DELETE via
trigger. Corrections are reversal entries that reference the original. Dashboards derive
revenue, receipts and cash position from the ledger, not from invoice status columns, so a
reconciliation check can compare both.

## Consequences
- + Trial balance always nets to zero; auditors can replay history.
- − Reports need aggregation over journal lines; mitigated with indexes and monthly summaries.
- Money is `BigDecimal` scale 2, HALF_EVEN; serialized as strings.
