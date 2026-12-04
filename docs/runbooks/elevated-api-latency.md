# Runbook — elevated API latency

**Signals:** `HighApiLatencyP95`.

1. Grafana: which service/route? Is it all routes (resource saturation) or one (query)?
2. JVM: check heap/GC and Hikari pending threads. Node: event loop lag.
3. DB: `SELECT query, mean_exec_time, calls FROM pg_stat_statements ORDER BY total_exec_time DESC LIMIT 10;` — look for sequential scans on tenant tables (missing `(org_id, …)` index).
4. Cache (commercial): hit ratio panel; a cold cache after deploy is expected to recover within one TTL.
5. Traces: Jaeger (http://localhost:16687) by correlation id to find the slow span.
6. Mitigate: scale replicas (HPA), roll back recent deploy, then fix and add a benchmark scenario that reproduces it (`tests/performance`).
