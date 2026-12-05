# Backup and restore

## Local (Docker Compose)

```bash
scripts/backup.sh                       # writes backups/<UTC timestamp>/<db>.dump + SHA256SUMS
scripts/restore.sh backups/<ts> energyflow_financial
```

Each bounded context is backed up and restored independently (database-per-context). After
restoring one context, others may be ahead of it; replay is safe because consumers are
idempotent:

1. Restore the database.
2. Reset that service's consumer group offsets to a time before the backup
   (`kafka-consumer-groups.sh --reset-offsets --to-datetime <backup time> --execute`).
3. Start the service; duplicate events are discarded by `processed_events`, missing ones are re-applied.
4. Validate: trial balance nets to zero; outbox drained; dashboard totals match the reconciliation report.

Limitation: replaying consumer offsets only restores what the context *consumes*. Facts the restored
context *produced* after the backup (for example a payment confirmed after the backup) are lost there,
while other contexts that already consumed their events keep them. The drill in
`docs/benchmarks/RESILIENCE.md` shows this: the commercial projection kept a payment the restored
financial database no longer had. Find such gaps by comparing the other contexts' projections with
the restored data, or let the PSP's webhook retries and the reconciliation report surface them.

The measured result of this procedure is recorded in `docs/benchmarks/RESILIENCE.md`.

## AWS reference

RDS automated backups (14 days PITR) + manual snapshots before migrations; cross-region
snapshot copy is a roadmap item. MSK topic retention (14 days, DLQ 30 days) bounds how far
back consumers can replay.
