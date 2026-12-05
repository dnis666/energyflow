# Reproducing the benchmarks

All numbers in this folder come from `tests/performance/suite.sh` on one laptop. They describe this
codebase on this machine with the synthetic dataset; they are not capacity claims for any other
environment.

## Environment used

| Item | Value |
|---|---|
| Machine | Apple M3, 8 cores, 24 GB RAM, macOS |
| Docker Desktop VM | 8 vCPUs, 7.7 GB RAM; every component below runs inside it |
| Load generator | k6 2.4.0 (`grafana/k6:2.4.0`) attached to the `energyflow_default` Compose network |
| Services | Images from `docker-compose.apps.yml` (Java 21 / Spring Boot 4.2 services, NestJS on Node 24); runtime settings per run in `environment.txt` (see below) |
| Infrastructure | PostgreSQL 17.6, Redis 7.4, Kafka 4.4, Keycloak 26.8, observability stack (`docker-compose.yml`) |
| Dataset | `node scripts/seed/generate.mjs full` loaded by each service (10 orgs, 1,013 contracts, 10,000 invoices, 44k journal entries, 2,000 leads) |

Load generator and system under test share the same 8 vCPUs, so the stress ceiling is a lower
bound influenced by k6 itself.

### Why everything runs inside Docker

A first attempt (kept in `tests/performance/results/attempt-host-network/`) ran the services as host
processes and k6 in a container reaching them through Docker Desktop's host gateway. At 300 req/s it
produced 10% errors, all `dial: i/o timeout`, while the services used under 15% CPU: the bottleneck was
Docker Desktop's VM-to-host network path, not the application. Those numbers are not used anywhere.

## Steps

```bash
node scripts/seed/generate.mjs full
docker compose -f docker-compose.yml -f docker-compose.apps.yml up -d --build
docker compose -f docker-compose.yml -f docker-compose.apps.yml --profile seed run --rm financial-seed   # first time only
COMMERCIAL_RATE_LIMIT_PER_MINUTE=1000000 TRACING_SAMPLING=0.1 \
  docker compose -f docker-compose.yml -f docker-compose.apps.yml up -d --force-recreate \
  financial-service energy-trading-service commercial-service
tests/performance/suite.sh <label>
```

Runtime settings used by the labelled runs:

| Label | Commercial workers | Commercial rate limit / user / min | Trace sampling | Memory limits | JVM GC |
|---|---|---|---|---|---|
| `baseline` | 1 (no cluster support yet) | 600 | 100% | none | G1 (ergonomic) |
| `attempt-final-serialgc` | 3 | 1,000,000 | 10% | JVM 1 GB, commercial 2 GB | Serial (ergonomic, unintended) |
| `attempt-final-oom` | 3 | 1,000,000 | 10% | JVM 1 GB (75% heap), commercial 2 GB | G1 (pinned) |
| `final` | 3 | 1,000,000 | 10% | JVM 1280 MB (60% heap), commercial 1536 MB | G1 (pinned) |
| `baseline-config` | 1 | 600 | 100% | 8 GB (effectively none) | G1 (pinned) |

`baseline-config` runs the final images with the baseline's runtime settings
(`COMMERCIAL_CLUSTER_WORKERS=1 TRACING_SAMPLING=1.0 JVM_SERVICE_MEMORY=8g COMMERCIAL_SERVICE_MEMORY=8g`),
so it separates configuration effects from the code and image changes and adds a capacity sweep for
the original settings.

`suite.sh` first runs a 60 s warm-up at 150 req/s (discarded; JIT and connection pools), resets
`pg_stat_statements`, then runs, in order and with 15 s pauses:

| Run | Scenario | Load | Target |
|---|---|---|---|
| read-steady | `read-mix.js` | 300 req/s for 3 min (constant arrival rate) | services directly |
| read-stress | `read-mix.js`, `PROFILE=stress` | ramp 50 → 2,000 req/s over 4.5 min | services directly |
| write | `write-mix.js` | 30 req/s for 2 min | services directly |
| read-gateway | `read-mix.js`, `MODE=gateway` | 150 req/s for 2 min | Nginx gateway |
| capacity-50/100/150 | `read-mix.js` | 50, 100 and 150 req/s, 90 s each | services directly (not in `baseline`) |

The gateway limits each client IP to 200 req/s (burst 400), so throughput runs bypass it and a
separate run below the limit measures the proxy's overhead.

Outputs in `tests/performance/results/<label>/`: k6 summaries (`*.summary.json`, `*.log`),
`environment.txt` (git commit, host, images, row counts), `container-samples.csv` (`docker stats` CPU
and memory per container, sampled continuously) and `pg-top-<db>.tsv` (top statements from `pg_stat_statements`, reset at the start).

## Workload

`read-mix.js` picks one of 17 endpoints per iteration with fixed weights: weights financial 45, energy 35,
commercial 23 (out of 103, so ≈44% / 34% / 22%) (dashboards, paged lists with random pages and filters, aging, cash flow, portfolio,
pipeline board). 10% of paged requests jump to deep pages. Each endpoint is called with the role a
real user would have.

`write-mix.js`: 45% manual R$ 1,00 payments on random open or overdue invoices (ledger entries + outbox),
10% replays of an earlier `Idempotency-Key`, 35% lead creation, 10% activities. Writes change the
local dataset; reseed for a pristine run.

## Caveats

- Single machine, shared CPU between load generator, services, Docker and the desktop session.
- Containers from other local projects (a few Postgres/Redis instances and two small web apps, about
  150 MB in total) were running in the same Docker VM during all runs. They were mostly idle, but
  they are noise the numbers include.
- Kafka showed CPU spikes to ~95% during read-only load with no messages produced; the cause was not
  investigated.
- Services run with their default settings unless `OPTIMIZATIONS.md` says otherwise.
- `docker stats` CPU% is relative to one vCPU (800% = all 8).
- Results vary between runs; compare runs from the same session and look at the raw files.
