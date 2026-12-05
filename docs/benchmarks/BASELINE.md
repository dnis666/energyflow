# Baseline

Run `tests/performance/results/baseline/` (2026-12-05 01:15 UTC, commit `5b2764d` plus the uncommitted
benchmark harness). Method and environment: [REPRODUCIBILITY.md](REPRODUCIBILITY.md). Everything ran in
the Docker Desktop VM (8 vCPU, 7.7 GB) with default service settings: no container memory limits, one
Node process for the commercial service, 100% trace sampling, commercial rate limit 600 requests per
minute per user.

## Results

| Run | Load | Achieved req/s | Dropped iterations | Errors | p50 | p95 | p99 |
|---|---|---|---|---|---|---|---|
| read-steady | 300 req/s for 3 min | 15.6 | 50,520 | 14.23% | 1.39 s | 61.9 s | 71.4 s |
| read-stress | ramp to 2,000 req/s | 70.0 | 234,827 | 17.64% | 36 ms | 14.3 s | 60.7 s |
| write-mix | 30 req/s for 2 min | 29.8 | 0 | 16.64% | 7.3 ms | 90.3 ms | 1.53 s |
| read-gateway | 150 req/s for 2 min | 65.1 | 7,980 | 3.14% | 20.9 ms | 1.07 s | 30.3 s |

Targets in the scenario thresholds (errors < 1%, p95 < 300 ms, p99 < 800 ms) were missed in every run.

read-steady per service (p50 / p95): commercial endpoints ≈ 60 s / 68–74 s (requests timing out);
energy 1.3–2.6 s / 8.8–12.2 s; financial 0.19–1.2 s / 3.7–7.8 s.

## What the baseline showed

- **The system collapsed instead of degrading.** At 300 req/s the arrival-rate executor ran out of
  virtual users (800) waiting on 60 s timeouts, so it achieved 15.6 req/s. The k6 log contains 410
  `request timeout` and 65 `i/o timeout` errors on the commercial service. The remaining failed checks
  are non-200 responses, which k6's summary does not break down by status.
- **Commercial rate limit.** The commercial service allows 600 requests per minute per user **and per
  endpoint** (Redis-backed; @nestjs/throttler keys on controller, handler and user). The workload sends
  every commercial read through three demo users, so at 300 req/s each of `gerente.vendas`'s
  endpoints receives about 17 req/s (≈1,050/min) and is throttled with 429. A direct test with one user
  calling one endpoint 700 times returned 590 × 200 and 110 × 429. The baseline's commercial errors are
  therefore a mix of 429s and timeouts, which the k6 summary cannot separate. At 150 req/s
  (`baseline-config` capacity run) each endpoint stays under 600/min and no request failed.
- **One Node event loop.** Probing the commercial service alone with the limit lifted, it reached 74
  req/s at a 200 req/s target with p95 24.6 s and 0 errors, and used 77% of one core at 100 req/s.
- **Queries are not the problem in isolation.** The heaviest trading statement (portfolio CTE, 77 ms
  mean under load) runs in 4.3 ms with `EXPLAIN ANALYZE` on an idle database; the indexes are used.
  Under load, mean times rise because Postgres, three JVM/Node services, Kafka, Keycloak, the
  observability stack and k6 share 8 vCPUs.
- **Memory pressure.** During the investigation the VM's 1 GB swap was full and the load average
  reached 25–34 on 8 vCPUs. The JVMs ran with `MaxRAMPercentage=75` and no container limit, so each could
  grow its heap toward 5.8 GB.
- **Container CPU over the suite** (mean / max, 100% = one vCPU): postgres 56 / 363, financial 47 / 399,
  commercial 44 / 157, trading 27 / 220, gateway 2 / 27, redis 3 / 36.

Top statements by total time (`pg-top-*.tsv`): trial balance (financial, 105 ms mean), monthly
dashboard aggregates over invoices, payments and journal lines (20–28 ms mean each), and the trading
portfolio/exposure CTEs (77–80 ms mean).

## Earlier invalid attempt

`results/attempt-host-network/` ran the services as host processes with k6 in a container. It produced
10% `dial: i/o timeout` errors while the services used under 15% CPU: the bottleneck was Docker
Desktop's VM-to-host networking. It is kept for transparency and not used for comparison.
