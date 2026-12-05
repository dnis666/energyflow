# Optimizations

What was changed after the [baseline](BASELINE.md), why, and how each change was verified. Results
are in [FINAL_RESULTS.md](FINAL_RESULTS.md). Changes are either code (they change what the services
do) or runtime configuration (they change how the same code is deployed); the distinction matters when
reading the numbers.

## 1. Commercial service: Node cluster workers (code + configuration)

**Evidence.** Alone, with the rate limit lifted, the commercial service peaked at 74 req/s, and a
single Node process used 77% of one core at 100 req/s. The service is CPU-bound on one event loop;
Postgres stayed below 50% during that probe.

**Change.** `CLUSTER_WORKERS` (default 1) forks that many workers sharing the HTTP port
(`src/main.ts`), restarting a worker that dies. `/metrics` returns the sum over all workers: each worker
asks the primary over IPC, and the primary runs prom-client's `AggregatorRegistry`
(`src/observability/cluster-metrics.ts`). Shared state was already safe for several processes: the
outbox relay locks rows with `FOR UPDATE SKIP LOCKED`, the Kafka consumer is a group, and rate limiting
and the growth cache live in Redis. Docker Compose sets 3 workers; Kubernetes keeps 1 per pod and
scales with replicas, which fits its 512 Mi limit.

**Verification.** Lint, build and the full test suite (81 tests, unit + Testcontainers) pass. In the
container, 1 primary + 3 workers run and `/metrics` returns aggregated values. Probe at a 200 req/s
target: 74 → 139 req/s achieved, 0 errors.

**Bug found while doing it.** prom-client only installs its worker-side IPC listener when an
`AggregatorRegistry` is constructed in the worker; `setRegistries` alone does not. The first build
returned HTTP 500 on `/metrics` (timeout waiting for workers). Fixed before measuring.

## 2. Commercial rate limit for load tests (configuration only)

**Evidence.** 600 requests per minute per user and per endpoint; the workload uses three demo users for
all commercial traffic, so above ~10 req/s per user and endpoint (around 170 req/s of total load) the
commercial requests were throttled with 429.

**Change.** `RATE_LIMIT_PER_MINUTE` is now set from `COMMERCIAL_RATE_LIMIT_PER_MINUTE` in
`docker-compose.apps.yml` (default still 600). Benchmark runs start the stack with `1000000`. The
protection itself is unchanged; this only stops a three-user load generator from being throttled as
if it were three people. Every result records the value in `environment.txt`.

## 3. Bounded memory for the services (configuration)

**Evidence.** Swap full and load average 25–34 during the baseline investigation; JVMs with
`MaxRAMPercentage=75` and no limit could each grow toward 5.8 GB in a 7.7 GB VM.

**Change.** `mem_limit` in Compose for each JVM service (`JVM_SERVICE_MEMORY`) and for the
commercial service with three workers (`COMMERCIAL_SERVICE_MEMORY`); final values below.

**Regression this caused, and the fix.** With 1 GB the JVM's ergonomics treat the container as a small
machine and switch to the Serial collector. The first final run (`results/attempt-final-serialgc/`)
was worse for the financial service than the baseline: 110 young-generation pauses totalling 41 s
(≈ 375 ms each, stop-the-world) and 61 Hikari connection timeouts. Both JVM images now pin
`-XX:+UseG1GC` in `JAVA_TOOL_OPTIONS`, which was the collector the baseline used implicitly.

**Second regression: OOM kills.** The next run (`results/attempt-final-oom/`) used G1 but kept 1 GB
with `MaxRAMPercentage=75` (768 MB heap). Heap plus metaspace, code cache and ~200 Tomcat thread stacks
exceeded the limit: the `docker stats` samples show trading climbing to ~1 GB and dropping to under
200 MB three times and financial once — the kernel killed the JVM and Docker restarted it. k6 recorded
11,471 `connection refused` errors in the stress run (7,322 financial, 4,149 trading) and 1,145 in the
100 req/s capacity run. The Kubernetes manifests had the same exposure (1536 Mi limit, 75% heap).

Fix: `MaxRAMPercentage=60` in both JVM images and a Compose limit of 1280 MB (heap still ~768 MB, ~512 MB
for everything else); commercial 1536 MB (it peaked at 1.03 GB with three workers). `suite.sh` now
appends each container's restart count, `OOMKilled` flag and start time to `environment.txt`, so a
restart during a run cannot go unnoticed again.

## 4. Trace sampling (configuration)

**Evidence.** In one commercial-only probe at 100 req/s, disabling the OpenTelemetry SDK gave p50
5.6 ms / p95 80 ms against p50 13.2 ms / p95 393 ms with it enabled. Repeated runs varied a lot because
of the memory pressure above, so this is indicative, not a measured overhead.

**Change.** `TRACING_SAMPLING` (default 1.0) now feeds the JVMs' existing
`management.tracing.sampling.probability` and the Node SDK's `parentbased_traceidratio` sampler. The
demo stack keeps 100%; benchmark runs use 0.1. Errors and logs are unaffected; only one in ten
traces is exported.

## 5. Gateway re-resolves upstream addresses (bug fix found by the benchmark)

**Evidence.** In the first final run, the gateway returned 9,817 × 502 and 317 × 504. Nginx resolved
service names once at startup; after the services were recreated with new IPs it kept sending
commercial traffic to the old energy address and energy traffic to an address now used by the k6
container.

**Change.** Upstreams use a shared `zone` and, in the container stack, `server … resolve` with Docker's
DNS (`RESOLVE_UPSTREAM=resolve`). Verified by recreating commercial and trading (their IPs swapped) and
calling both through the gateway: 200 / 200. Host mode (`/etc/hosts`) and Kubernetes (stable
ClusterIPs) keep the previous configuration, and `nginx -t` passes for host mode.

## Considered and not done

- **Caching dashboards with a TTL.** The financial and trading dashboards are read right after writes
  in the e2e scenarios and integration tests; a TTL cache would show stale values. A correct version
  needs event-driven invalidation and is on the roadmap.
- **Query or index changes.** The slow statements use their indexes and run in a few milliseconds in
  isolation; their time under load is CPU contention.
- **Raising connection pools.** Postgres was not waiting on connections; more connections would add
  contention on the same 8 vCPUs. Note that three commercial workers × 20 connections is 60 connections
  (`max_connections` is 300).

## Workload change between runs

After the baseline, the organization used by the write scenario had no `OPEN` invoices left (the
baseline's R$ 1.00 payments had made them partially paid). `write-mix.js` now pays `OPEN` or `OVERDUE`
invoices. Paying an overdue invoice is a different code path, so write results are not strictly
comparable with the baseline. A manual probe that paid a `PARTIALLY_PAID` invoice returned 409; the
cause was the probe reusing a payment reference (unique per organization), not the invoice status.
Partially paid invoices accept payments. The service now answers that case with the problem type
`duplicate-payment-reference` instead of a generic integrity violation (`40f7048`).
