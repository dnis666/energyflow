#!/usr/bin/env bash
# Logical backup of every bounded-context database (custom format, compressed).
set -euo pipefail
OUT=${1:-backups/$(date -u +%Y%m%dT%H%M%SZ)}
mkdir -p "$OUT"
for db in energyflow_financial energyflow_trading energyflow_commercial energyflow_intelligence keycloak; do
  docker compose exec -T postgres pg_dump -U postgres -Fc "$db" > "$OUT/$db.dump"
  printf '%-28s %s\n' "$db" "$(du -h "$OUT/$db.dump" | cut -f1)"
done
( cd "$OUT" && shasum -a 256 *.dump > SHA256SUMS )
echo "backup written to $OUT"
