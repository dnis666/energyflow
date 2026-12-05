#!/usr/bin/env bash
# Runs one k6 scenario in Docker and stores the raw summary under results/<label>/.
# Usage: tests/performance/run.sh <scenario> <label> [extra k6 args]
# TARGET=compose (default) runs k6 inside the Compose network against the containers;
# TARGET=host reaches services running on the host through Docker Desktop's host gateway.
set -euo pipefail
cd "$(dirname "$0")"
SCENARIO=$1; LABEL=$2; shift 2
OUT=results/$LABEL
mkdir -p "$OUT"
TARGET=${TARGET:-compose}
if [ "$TARGET" = compose ]; then
  NET=(--network energyflow_default); KC_DEFAULT=http://keycloak:8080
else
  NET=(--add-host energyflow-host:host-gateway); KC_DEFAULT=http://energyflow-host:8180
fi
for _ in $(seq 60); do
  curl -sf -o /dev/null "${KEYCLOAK_HEALTH_URL:-http://localhost:8180/realms/energyflow/.well-known/openid-configuration}" && break
  sleep 2
done
docker run --rm -i "${NET[@]}" \
  -e TARGET="$TARGET" -e KEYCLOAK_URL="${KEYCLOAK_URL:-$KC_DEFAULT}" \
  -e MODE="${MODE:-direct}" -e PROFILE="${PROFILE:-normal}" \
  -e RATE="${RATE:-}" -e DURATION="${DURATION:-}" -e ONLY="${ONLY:-}" \
  -v "$PWD:/perf" -w /perf grafana/k6:2.4.0 run \
  --summary-export "/perf/$OUT/$SCENARIO.summary.json" \
  --summary-trend-stats "avg,min,med,p(90),p(95),p(99),max" \
  "$@" "scenarios/$SCENARIO.js" 2>&1 | tee "$OUT/$SCENARIO.log" || status=$?
python3 strip-summary.py "$OUT/$SCENARIO.summary.json"
exit "${status:-0}"
