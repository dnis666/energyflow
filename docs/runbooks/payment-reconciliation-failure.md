# Runbook — payment reconciliation failure

**Signals:** alert `ReconciliationDiscrepancies`; reconciliation report shows `MISSING_IN_LEDGER`, `MISSING_AT_PROVIDER` or `AMOUNT_MISMATCH`.

1. Open Financeiro → Conciliação, filter the run, export unmatched items.
2. `MISSING_IN_LEDGER` (provider paid, we did not record): check financial-service logs by provider reference (`providerReference`) and the webhook table. If the webhook was rejected (bad signature, timeout), replay it from the provider statement via the reconciliation "registrar pagamento" action — it goes through the same idempotent path, so replaying twice is safe.
3. `MISSING_AT_PROVIDER` (we recorded, provider did not): never delete. Post a reversal through the payment reversal endpoint (creates compensating journal entry) after confirming with the provider.
4. `AMOUNT_MISMATCH`: usually partial payment or fee difference. Compare `amount` and `feeAmount`; post an adjustment entry with justification.
5. Re-run reconciliation; the run must end with zero unmatched or each exception justified in the audit trail.
