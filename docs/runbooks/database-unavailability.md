# Runbook — database unavailability

**Signals:** readiness DOWN, `DatabaseConnectionsSaturated`, 5xx spike.

1. `docker compose ps postgres` / RDS console: is the instance up? Failover in progress (Multi-AZ takes ~60–120 s)?
2. Services report not-ready (removed from load balancing) but stay alive; outbox relays and consumers pause and resume automatically. Kafka retains events, so no data is lost while the DB is down.
3. Saturation without outage: check `pg_stat_activity` for long transactions and `pg_stat_statements` for the top queries; kill runaway queries; scale replicas down if a deploy multiplied pools.
4. After recovery verify: outbox backlog drains (`energyflow_outbox_pending` → 0), consumer lag returns to ~0, trial balance endpoint nets to zero.
5. Restore from backup if data is lost: see `docs/operations/backup-restore.md`.
