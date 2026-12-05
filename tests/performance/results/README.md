# Result directories

k6 summaries (`*.summary.json`, with `setup_data` removed because it holds access tokens), `environment.txt`,
container CPU/memory samples and `pg_stat_statements` tops are committed; raw k6 logs are not.
`python3 tests/performance/report.py <label> [<label-to-compare>]` prints the tables.
How each label was configured is in `docs/benchmarks/REPRODUCIBILITY.md`.

| Directory | What it is |
|---|---|
| `baseline` | First valid suite run, original settings (`docs/benchmarks/BASELINE.md`) |
| `attempt-host-network` | Invalid: k6 on the host network through Docker Desktop; kept for the record |
| `baseline-config` | Control: current images with the baseline settings |
| `attempt-final-serialgc` | Failed tuning: 1 GB limit made the JVMs pick Serial GC |
| `attempt-final-oom` | Failed tuning: G1 pinned but 75% heap in 1 GB, JVMs OOM-killed |
| `final` | Final settings (`docs/benchmarks/FINAL_RESULTS.md`) |
| `attempt-extended-*` | Three invalid attempts (2026-12-05 13:19–13:50) to add 200 and 250 req/s to the final sweep; see `docs/benchmarks/FINAL_RESULTS.md` |
| `probe-com*` | Commercial endpoints only (`ONLY=commercial`) at the rate in the name; `-cluster` with 3 workers, `-nolimit` with the rate limit lifted |
| `probe-energy`, `probe-financial` | One service's endpoints only, used to check queries were not the bottleneck |
| `probe-trace-*` | Commercial at 100 req/s with tracing off/on; repeated `on` runs vary because of VM memory pressure |

Probes are single short runs used for diagnosis, not results; `docs/benchmarks/OPTIMIZATIONS.md` cites
them with that caveat.
