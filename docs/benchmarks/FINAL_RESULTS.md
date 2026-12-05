# Final results

Runs in `tests/performance/results/`. Method: [REPRODUCIBILITY.md](REPRODUCIBILITY.md); baseline
analysis: [BASELINE.md](BASELINE.md); what changed: [OPTIMIZATIONS.md](OPTIMIZATIONS.md). All numbers
come from one laptop (Apple M3, Docker Desktop VM with 8 vCPU and 7.7 GB) where the load generator,
all services, Postgres, Kafka, Keycloak and the observability stack share the same CPUs. They describe
this codebase on this machine with the synthetic dataset, not capacity anywhere else.

| Label | When (UTC) | What it is |
|---|---|---|
| `baseline` | 2026-12-05 01:15 | Original images and settings |
| `attempt-final-serialgc` | 02:03 | First optimized run; invalid (Serial GC, stale gateway IPs) |
| `attempt-final-oom` | 02:21 | Second optimized run; invalid (JVMs OOM-killed under stress) |
| `baseline-config` | 02:45 | Final images, original runtime settings (separates config from code) |
| `final` | 03:09 | Final images and settings; no container restarts during the run |

## Overall

| Run | Label | Achieved req/s | Errors | p50 | p95 | p99 |
|---|---|---|---|---|---|---|
| read-steady (300 req/s target) | baseline | 15.6 | 14.23% | 1.39 s | 61.9 s | 71.4 s |
| | baseline-config | 44.5 | 9.91% | 1.29 s | 60.5 s | 77.9 s |
| | **final** | **267.6** | **0.00%** | 1.28 s | 6.05 s | 10.0 s |
| read-stress (ramp to 2,000 req/s) | baseline | 70.0 | 17.64% | 36 ms | 14.3 s | 60.7 s |
| | baseline-config | 87.9 | 19.48% | 959 ms | 33.8 s | 62.0 s |
| | **final** | **266.7** | **0.25%** | 879 ms | 18.6 s | 36.2 s |
| write-mix (30 req/s) | baseline | 29.8 | 16.64% | 7.3 ms | 90.3 ms | 1.53 s |
| | baseline-config | 30.0 | 16.44% | 5.8 ms | 28.1 ms | 140 ms |
| | **final** | **30.0** | **0.00%** | 6.8 ms | 62.9 ms | 692 ms |
| read-gateway (150 req/s) | baseline | 65.1 | 3.14% | 20.9 ms | 1.07 s | 30.3 s |
| | baseline-config | 51.0 | 1.03% | 6.2 ms | 278 ms | 30.8 s |
| | **final** | **148.2** | **0.00%** | 10.8 ms | 411 ms | 1.39 s |

## Capacity sweep (read mix, 90 s per rate, services directly)

| Target req/s | baseline-config: achieved / errors / p95 / p99 | final: achieved / errors / p95 / p99 |
|---|---|---|
| 50 | 49.9 / 0% / 31.4 ms / 84.7 ms | 49.9 / 0% / 25.5 ms / 58.8 ms |
| 100 | 99.8 / 0% / 27.7 ms / 101 ms | 99.8 / 0% / 22.2 ms / 59.2 ms |
| 150 | 147.2 / 0% / 34.4 ms / 143 ms | 149.6 / 0% / 24.8 ms / 68.4 ms |

The original `baseline` did not include the sweep.

## Reading the numbers

- **Where it helped.** Under overload the final configuration keeps serving: at a 300 req/s target it
  completed 267.6 req/s with no failed request, where the baseline completed 15.6 req/s with 14% errors
  and the original settings on the final images 44.5 req/s with 10% errors. The stress ramp saturates
  at about 267 req/s instead of 70–88 req/s. Writes and the gateway run finish without errors.
- **Where it did not.** At 50–150 req/s both configurations meet every threshold; the final one has
  somewhat lower tails (p99 at 150 req/s: 68 ms against 143 ms). The optimizations raise the ceiling
  and remove failure modes; they do not make an unloaded request faster.
- **Targets missed.** The scenario thresholds (p95 < 300 ms, p99 < 800 ms, per-endpoint p95 < 500 ms)
  are still missed at 300 req/s: p95 6.05 s. The highest rate measured that meets them is 150 req/s
  (p95 24.8 ms); 200–250 req/s has no valid measurement (see below). The gateway run at 150 req/s also misses the p95 target
  (411 ms) although it has no errors.
- **Which change mattered.** `baseline-config` uses the final images with the original settings and
  behaves like the baseline under overload, so the improvement comes from configuration: three
  commercial workers, bounded memory with G1, 10% trace sampling and the raised rate limit for the
  load generator. The rate limit alone explains part of the error rate (429s), not the throughput:
  `attempt-final-oom` had it raised and still achieved 97.6 req/s at 300 req/s because the JVMs were
  being OOM-killed.
- **Per-endpoint latency is not comparable across runs at 300 req/s.** In the baseline most virtual
  users were stuck on commercial timeouts, so financial and energy endpoints saw only a fraction of
  the load; in the final run they served 17× more requests. Financial p95 at 300 req/s, for example,
  is 3.4–10.9 s in the final run against 3.7–7.8 s in the baseline at a much lower effective rate.

## Final run, read-steady per endpoint (300 req/s target)

| Endpoint | p50 | p95 |
|---|---|---|
| commercial (customers, pipeline, growth, leads, health) | 354–919 ms | 2.2–3.3 s |
| energy (dashboard, portfolio, measurements, contracts, exposure) | 1.6–2.2 s | 4.7–7.5 s |
| financial (dashboard, cash flow, invoices, payments, top risk, aging, trial balance) | 0.65–3.2 s | 3.4–10.9 s |

The financial dashboard and cash flow have the highest tails (p95 10.9 s and 9.4 s); they run several
monthly aggregates per request, and Postgres averaged 156% CPU (max 501%) during the suite.

## Write path (final run)

| Endpoint | p50 | p95 |
|---|---|---|
| manual payment (ledger entries + outbox) | 7.7 ms | 94.9 ms |
| lead creation | 6.4 ms | 53.7 ms |
| activity creation | 5.0 ms | 46.2 ms |
| idempotent payment replay | 1.8 ms | 11.3 ms |

The final write run pays `OPEN` or `OVERDUE` invoices, the baseline only `OPEN` ones (see
OPTIMIZATIONS.md), so the payment numbers are close but not strictly comparable.

## Resilience drills

See [RESILIENCE.md](RESILIENCE.md).

## Attempts to measure 200–250 req/s (invalid)

Ten hours after the final run, with the final images and settings, three attempts ran the sweep at 150,
200 and 250 req/s. None is usable, because each one also failed at 150 req/s, the rate the final run
had passed with 0% errors:

| Directory | What went wrong | 150 req/s in that attempt |
|---|---|---|
| `attempt-extended-keycloak-restart` | Keycloak restarted as the run began; k6 setup got no tokens | no requests sent (setup failed) |
| `attempt-extended-overloaded` | VM swap full; Kafka took 68 s to load consumer offsets | 8.7 req/s, 53% errors |
| `attempt-extended-degraded` | load average 20–84 on 8 vCPUs, above 40 after the first minute (`loadavg.txt`) | 16.4 req/s, 29% errors |

Single requests on the idle stack in between answered in 35–270 ms. The load generator, other local
projects' containers and the stack share one VM whose state had drifted since the final run, so these
numbers describe that VM, not the code. A valid measurement needs a fresh Docker Desktop start with only
this stack running. The attempts led to one harness fix: `run.sh` now waits for Keycloak before starting
k6.
