#!/usr/bin/env bash
# Runs one k6 scenario in Docker and stores the raw summary under results/<label>/.
# Usage: tests/performance/run.sh <scenario> <label> [extra k6 args]
set -euo pipefail
cd "$(dirname "$0")"
SCENARIO=$1; LABEL=$2; shift 2
OUT=results/$LABEL
mkdir -p "$OUT"
docker run --rm -i \
  -e BASE_URL="${BASE_URL:-http://host.docker.internal:8080}" \
  -e KEYCLOAK_URL="${KEYCLOAK_URL:-http://host.docker.internal:8180}" \
  -e PROFILE="${PROFILE:-normal}" \
  -v "$PWD:/perf" -w /perf grafana/k6:latest run \
  --summary-export "/perf/$OUT/$SCENARIO.summary.json" \
  --summary-trend-stats "avg,min,med,p(90),p(95),p(99),max" \
  "$@" "scenarios/$SCENARIO.js" 2>&1 | tee "$OUT/$SCENARIO.log"
