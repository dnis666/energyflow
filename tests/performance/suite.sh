#!/usr/bin/env bash
# Runs the benchmark suite in a fixed order and stores everything under results/<label>/.
# Usage: tests/performance/suite.sh <label>
set -euo pipefail
cd "$(dirname "$0")"
LABEL=$1
OUT=results/$LABEL
mkdir -p "$OUT"
PG="docker exec -i energyflow-postgres-1 psql -U postgres -At"

CONTAINERS="energyflow-financial-service-1 energyflow-energy-trading-service-1 energyflow-commercial-service-1 energyflow-postgres-1 energyflow-api-gateway-1 energyflow-redis-1"

sample() {
  local file=$OUT/container-samples.csv
  echo "ts,container,cpu_pct,mem" > "$file"
  while true; do
    docker stats --no-stream --format '{{.Name}},{{.CPUPerc}},{{.MemUsage}}' $CONTAINERS 2>/dev/null \
      | awk -v t="$(date +%s)" -F, '{gsub("%","",$2); split($3,m," / "); print t","$1","$2","m[1]}' >> "$file"
  done
}

{
  echo "date: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "git: $(git rev-parse --short HEAD)$(git diff --quiet || echo '-dirty')"
  echo "host: $(sysctl -n machdep.cpu.brand_string), $(sysctl -n hw.ncpu) cores, $(( $(sysctl -n hw.memsize) / 1073741824 )) GB"
  echo "docker: $(docker version --format '{{.Server.Version}}')"
  echo "docker VM: $(docker info --format '{{.NCPU}} CPUs, {{.MemTotal}} bytes')"
  for c in $CONTAINERS; do echo "$c: $(docker inspect --format '{{.Config.Image}} {{.Image}}' "$c" | cut -c1-90) limits cpu=$(docker inspect --format '{{.HostConfig.NanoCpus}}' "$c") mem=$(docker inspect --format '{{.HostConfig.Memory}}' "$c")"; done
  for c in $CONTAINERS; do
    echo "$c env: $(docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$c" | grep -E '^(TRACING_SAMPLING|OTEL_TRACES_SAMPLER_ARG|CLUSTER_WORKERS|RATE_LIMIT_PER_MINUTE|DB_POOL_SIZE|DB_POOL_MAX)=' | tr '\n' ' ')"
  done
  echo "docker VM memory (MB): $(docker run --rm alpine free -m | awk '/Mem|Swap/ {printf "%s total=%s used=%s; ", $1, $2, $3}')"
  echo "rows: invoices=$($PG -d energyflow_financial -c 'select count(*) from invoice') journal_entries=$($PG -d energyflow_financial -c 'select count(*) from journal_entry') payments=$($PG -d energyflow_financial -c 'select count(*) from payment') contracts=$($PG -d energyflow_trading -c 'select count(*) from contracts')"
} > "$OUT/environment.txt"

RATE=150 DURATION=60s ./run.sh read-mix "$LABEL-warmup" --quiet >/dev/null || true
rm -rf "results/$LABEL-warmup"
sleep 10

for db in energyflow_financial energyflow_trading energyflow_commercial; do
  $PG -d "$db" -c 'select pg_stat_statements_reset()' >/dev/null
done

sample & SAMPLER=$!
trap 'kill $SAMPLER 2>/dev/null || true' EXIT

RATE=${READ_RATE:-300} DURATION=3m ./run.sh read-mix "$LABEL" --quiet >/dev/null || true
mv "$OUT/read-mix.summary.json" "$OUT/read-steady.summary.json"; mv "$OUT/read-mix.log" "$OUT/read-steady.log"
sleep 15
PROFILE=stress ./run.sh read-mix "$LABEL" --quiet >/dev/null || true
mv "$OUT/read-mix.summary.json" "$OUT/read-stress.summary.json"; mv "$OUT/read-mix.log" "$OUT/read-stress.log"
sleep 15
RATE=${WRITE_RATE:-30} DURATION=2m ./run.sh write-mix "$LABEL" --quiet >/dev/null || true
sleep 15
MODE=gateway RATE=150 DURATION=2m ./run.sh read-mix "$LABEL" --quiet >/dev/null || true
mv "$OUT/read-mix.summary.json" "$OUT/read-gateway.summary.json"; mv "$OUT/read-mix.log" "$OUT/read-gateway.log"
for rate in ${CAPACITY_RATES:-50 100 150}; do
  sleep 15
  RATE=$rate DURATION=90s ./run.sh read-mix "$LABEL" --quiet >/dev/null || true
  mv "$OUT/read-mix.summary.json" "$OUT/capacity-$rate.summary.json"; mv "$OUT/read-mix.log" "$OUT/capacity-$rate.log"
done

for db in energyflow_financial energyflow_trading energyflow_commercial; do
  $PG -d "$db" -F $'\t' -c "select calls, round(total_exec_time)::bigint as total_ms, round(mean_exec_time::numeric,2) as mean_ms, round(max_exec_time::numeric,1) as max_ms, left(regexp_replace(query, '\s+', ' ', 'g'), 220) from pg_stat_statements where dbid = (select oid from pg_database where datname = current_database()) order by total_exec_time desc limit 15" > "$OUT/pg-top-$db.tsv"
done
for c in $CONTAINERS; do
  echo "$c after run: restarts=$(docker inspect -f '{{.RestartCount}}' "$c") oom_killed=$(docker inspect -f '{{.State.OOMKilled}}' "$c") started=$(docker inspect -f '{{.State.StartedAt}}' "$c")"
done >> "$OUT/environment.txt"
echo "done: $OUT"
