# Resilience drills

`tests/resilience/drills.sh [kafka|postgres|dlq|restore]` runs failure drills against the full Compose
stack and writes `tests/resilience/results/<timestamp>.md`. Results below are from 2026-12-05:
`20261205T033250Z` (all four drills) and `20261205T033358Z` (restore again, after fixing
`restore.sh`). Single laptop, synthetic data; times are from one run each unless stated.

| Drill | What was done | Result |
|---|---|---|
| Kafka unavailable | `docker compose stop kafka`, then 5 manual payments | 5 × 201; 5 outbox rows pending; financial and commercial readiness stayed 200. After `start kafka` the outbox drained to 0 in 3.4 s |
| PostgreSQL restart | `docker restart` of the shared Postgres | First successful authenticated GET: financial 0.8 s, energy 1.0 s, commercial 1.1 s after the restart returned. An earlier run (discarded because of a script bug in another drill) measured 10.1–10.5 s for the same drill, so expect anywhere in that range |
| Malformed event | One non-envelope record on `energy.consumption.measured.v1` | Routed to `energy.consumption.measured.v1.dlq` after 8.0 s (four retries with 0.5/1/2/4 s backoff); consumer lag back to 0; service ready |
| Backup and restore (financial) | `scripts/backup.sh`, one payment after the backup, stop the service, `scripts/restore.sh`, reset the consumer group to the backup time, start | Backup 3.0 s (14 MB dump). Restore 2.6 s; service ready 6.8 s after start. Row counts identical to the backup (11,543 invoices, 16,056 payments, 51,166 journal entries); ledger nets to 0.00; outbox empty |

## Findings

1. **`restore.sh` failed after `pg_stat_statements` was added to the init SQL.** The first restore
   exited 1: restoring as the database owner cannot create a superuser-only extension
   (`permission denied to create extension "pg_stat_statements"`). The data itself was restored. Fix:
   `restore.sh` now drops the extension from the restore list, restores with `--exit-on-error`, and
   recreates the extension as `postgres`. The second run exited 0.
2. **Restoring one context makes the others disagree with it.** The payment made after the backup was
   lost by the restore, but its `financial.payment.confirmed` event had already been published, so the
   commercial projection still counts it: for the drill invoice, commercial shows R$ 16.00 paid and
   financial R$ 14.00 after two restore drills. Resetting the financial consumer offsets re-applies
   events the financial service consumes; it cannot recover facts the financial service itself
   produced. In a real system the PSP's webhook retries or the daily reconciliation would surface the
   missing payment; here it is a known limitation, recorded in `docs/operations/backup-restore.md`.
3. The Kafka drill confirms the outbox decouples the write path from the broker: the API kept
   accepting payments while Kafka was down and nothing was lost.

## Not drilled

Node crash in the middle of a Kafka batch, network partitions, disk full, Keycloak outage, and running
several replicas of a service at once (the e2e suite covers a financial-service outage with
recovery in 11.3 s from restart to invoice).
