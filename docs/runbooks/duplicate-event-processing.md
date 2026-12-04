# Runbook — duplicate event processing

Duplicates are expected (at-least-once delivery, provider webhook retries). They are harmless
when the idempotency layers work:

1. `processed_events` unique event id per consumer.
2. Business constraints: one invoice per (contract, competence); one payment per provider reference; idempotency keys on API writes.

If a duplicate side effect is found (e.g. two invoices for the same competence):
1. Freeze: disable the consumer (scale to 0) to stop further damage.
2. Find the cause: which layer let it through (missing constraint? different event ids for the same fact?).
3. Compensate through the domain: cancel the duplicate invoice (reversal entry), never delete rows.
4. Add a regression test reproducing the duplicate, then re-enable the consumer.
