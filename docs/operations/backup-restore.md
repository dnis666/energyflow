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

The measured result of this procedure is recorded in `docs/benchmarks/FINAL_RESULTS.md` (recovery section).

## AWS reference

RDS automated backups (14 days PITR) + manual snapshots before migrations; cross-region
snapshot copy is a roadmap item. MSK topic retention (14 days, DLQ 30 days) bounds how far
back consumers can replay.
