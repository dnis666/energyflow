# Runbook — financial inconsistency

**Signals:** `LedgerImbalanceDetected`, trial balance ≠ 0, dashboard revenue ≠ sum of invoices for a period, invoice `paidAmount` ≠ sum of confirmed payments.

1. Run `GET /api/v1/financial/ledger/trial-balance` and the consistency check endpoint; note the first failing period.
2. Ledger rows are immutable, so the inconsistency is either a missing posting or an invoice/payment state drift. Compare the audit trail for the affected entity.
3. Correct with a compensating entry (reversal or adjustment) referencing the incident id; never UPDATE ledger tables (the trigger rejects it).
4. Record the incident and the correcting entry ids in the audit log comment.
