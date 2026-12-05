#!/usr/bin/env bash
# Failure and recovery drills against the full Compose stack (docker-compose.yml + docker-compose.apps.yml).
# Writes tests/resilience/results/<UTC timestamp>.md. Usage: tests/resilience/drills.sh [kafka|postgres|dlq|restore ...]
set -uo pipefail
cd "$(dirname "$0")/../.."
TS=$(date -u +%Y%m%dT%H%M%SZ)
OUT=tests/resilience/results/$TS.md
mkdir -p "$(dirname "$OUT")"
DC=(docker compose -f docker-compose.yml -f docker-compose.apps.yml)
KC=${KEYCLOAK_URL:-http://localhost:8180}
FIN=http://localhost:8081/api/v1/financial
COM=http://localhost:8083/api/v1/commercial
DRILLS=${*:-kafka postgres dlq restore}

now() { python3 -c 'import time; print(f"{time.time():.3f}")'; }
since() { python3 -c "print(f'{$(now) - $1:.1f}')"; }
log() { echo "$*" | tee -a "$OUT"; }
sql() { docker exec -i energyflow-postgres-1 psql -U postgres -At -d "$1" -c "$2"; }
token() {
  curl -sf -d grant_type=password -d client_id=energyflow-web -d username="$1" -d password=energyflow-demo \
    "$KC/realms/energyflow/protocol/openid-connect/token" | jq -r .access_token
}
code() { curl -s -o /dev/null -w '%{http_code}' --max-time 3 "$@" || true; }
wait_until() {
  local limit=$1 t0
  shift
  t0=$(now)
  until "$@" >/dev/null 2>&1; do
    python3 -c "import sys; sys.exit(0 if $(now) - $t0 < $limit else 1)" || return 1
    sleep 0.5
  done
}
is() { [ "$($1)" = "$2" ]; }
pending_outbox() { sql energyflow_financial "select count(*) from outbox_event where published_at is null"; }
offset() {
  docker exec energyflow-kafka-1 /opt/kafka/bin/kafka-get-offsets.sh --bootstrap-server localhost:9092 --topic "$1" 2>/dev/null \
    | awk -F: '{s += $3} END {print s + 0}'
}
open_invoice() {
  local s id
  for s in OPEN OVERDUE; do
    id=$(curl -sf -H "Authorization: Bearer $FTOK" "$FIN/invoices?status=$s&size=1" | jq -r '.items[0].id // empty')
    [ -n "$id" ] && { echo "$id"; return; }
  done
  echo "no OPEN or OVERDUE invoice" >&2
  return 1
}
pay() {
  code -X POST "$FIN/invoices/$1/payments" -H "Authorization: Bearer $FTOK" -H 'Content-Type: application/json' \
    -H "Idempotency-Key: $2" -d "{\"amount\":\"1.00\",\"method\":\"PIX\",\"reference\":\"$2\"}"
}
fin_ready() { [ "$(code http://localhost:8081/actuator/health/readiness)" = 200 ]; }
fin_api_ok() { [ "$(code -H "Authorization: Bearer $FTOK" "$FIN/invoices?size=1")" = 200 ]; }
energy_api_ok() { [ "$(code -H "Authorization: Bearer $TTOK" http://localhost:8082/api/v1/energy/contracts?size=1)" = 200 ]; }
com_api_ok() { [ "$(code -H "Authorization: Bearer $CTOK" "$COM/leads?size=1")" = 200 ]; }
ledger_net() { sql energyflow_financial "select coalesce(sum(case when side = 'D' then amount else -amount end), 0) from journal_line"; }
counts() {
  sql energyflow_financial "select (select count(*) from invoice) || ' invoices, ' || (select count(*) from payment) || ' payments, ' || (select count(*) from journal_entry) || ' journal entries'"
}

FTOK=$(token financeiro); TTOK=$(token trader); CTOK=$(token gerente.vendas)
log "# Resilience drills $TS"
log ""
log "git $(git rev-parse --short HEAD)$(git diff --quiet || echo '-dirty'); stack: docker-compose.yml + docker-compose.apps.yml"

drill_kafka() {
  log ""
  log "## Kafka unavailable while the financial service accepts writes"
  local inv before during codes="" t0 i
  inv=$(open_invoice)
  before=$(pending_outbox)
  "${DC[@]}" stop kafka >/dev/null 2>&1
  t0=$(now)
  for i in 1 2 3 4 5; do codes+="$(pay "$inv" "drill-kafka-$TS-$i") "; done
  during=$(pending_outbox)
  log "- Kafka stopped. 5 manual payments on invoice $inv answered: $codes"
  log "- Pending outbox rows: $before before, $during during the outage"
  log "- Financial readiness during the outage: $(code http://localhost:8081/actuator/health/readiness); commercial readiness: $(code http://localhost:8083/health/ready)"
  "${DC[@]}" start kafka >/dev/null 2>&1
  t0=$(now)
  if wait_until 300 is pending_outbox 0; then
    log "- Kafka started; outbox drained to 0 pending rows after $(since "$t0") s"
  else
    log "- FAILED: outbox still has $(pending_outbox) pending rows 300 s after Kafka restarted"
  fi
}

drill_postgres() {
  log ""
  log "## PostgreSQL restart"
  local t0 svc
  docker restart energyflow-postgres-1 >/dev/null
  t0=$(now)
  log "- Postgres restarted (docker restart, $(since "$t0") s)"
  for svc in fin_api_ok energy_api_ok com_api_ok; do
    if wait_until 180 "$svc"; then
      log "- $svc: first successful authenticated GET $(since "$t0") s after the restart returned"
    else
      log "- FAILED: $svc not answering 200 within 180 s"
    fi
  done
}

drill_dlq() {
  log ""
  log "## Malformed event on a consumed topic"
  local topic=energy.consumption.measured.v1 before t0 lag
  before=$(offset "$topic.dlq")
  printf 'drill-%s:{"eventId":"not-a-uuid","payload":42}\n' "$TS" | docker exec -i energyflow-kafka-1 \
    /opt/kafka/bin/kafka-console-producer.sh --bootstrap-server localhost:9092 --topic "$topic" \
    --property parse.key=true --property key.separator=: >/dev/null 2>&1
  t0=$(now)
  log "- Published one malformed record to $topic (DLQ offset before: $before)"
  dlq_grew() { [ "$(offset "$topic.dlq")" -gt "$before" ]; }
  if wait_until 120 dlq_grew; then
    log "- Routed to $topic.dlq after $(since "$t0") s"
  else
    log "- FAILED: nothing reached $topic.dlq within 120 s (offset now $(offset "$topic.dlq"))"
  fi
  sleep 2
  lag=$(docker exec energyflow-kafka-1 /opt/kafka/bin/kafka-consumer-groups.sh --bootstrap-server localhost:9092 \
    --describe --group financial-service 2>/dev/null | awk -v t="$topic" '$2 == t {s += $6} END {print s + 0}')
  log "- financial-service consumer lag on $topic afterwards: $lag; readiness $(code http://localhost:8081/actuator/health/readiness)"
}

drill_restore() {
  log ""
  log "## Backup and restore of the financial database"
  local dir=backups/drill-$TS t0 bt before inv after rc
  mkdir -p backups
  t0=$(now)
  scripts/backup.sh "$dir" > "$dir.log" 2>&1 || true
  bt=$(date -u +%Y-%m-%dT%H:%M:%S.000)
  log "- scripts/backup.sh: $(since "$t0") s; $(grep energyflow_financial "$dir.log" | awk '{print $2}') for energyflow_financial"
  before=$(counts)
  log "- At backup: $before; ledger net $(ledger_net)"
  inv=$(open_invoice)
  log "- Write after the backup (will be lost by the restore): payment on $inv -> $(pay "$inv" "drill-restore-$TS"); now $(counts)"
  sleep 5
  "${DC[@]}" stop financial-service >/dev/null 2>&1
  t0=$(now)
  scripts/restore.sh "$dir" energyflow_financial > "$dir.restore.log" 2>&1
  rc=$?
  log "- scripts/restore.sh exit $rc after $(since "$t0") s$( [ $rc -ne 0 ] && echo "; errors: $(grep -ciE 'error' "$dir.restore.log") lines, first: $(grep -m1 -iE 'error' "$dir.restore.log" | cut -c1-160)")"
  docker exec energyflow-kafka-1 /opt/kafka/bin/kafka-consumer-groups.sh --bootstrap-server localhost:9092 \
    --group financial-service --reset-offsets --all-topics --to-datetime "$bt" --execute >/dev/null 2>&1
  log "- Consumer group financial-service reset to $bt"
  t0=$(now)
  "${DC[@]}" start financial-service >/dev/null 2>&1
  if wait_until 240 fin_ready; then log "- financial-service ready $(since "$t0") s after start"; else log "- FAILED: not ready in 240 s"; fi
  after=$(counts)
  log "- After restore: $after; ledger net $(ledger_net); pending outbox $(pending_outbox)"
  [ "$after" = "$before" ] && log "- Row counts match the backup" || log "- Row counts differ from the backup"
  log "- Commercial projection of invoice $inv: $(sql energyflow_commercial "select paid_amount || ' paid, status ' || status from invoices_projection where id = '$inv'"); financial: $(sql energyflow_financial "select paid_amount || ' paid, status ' || status from invoice where id = '$inv'")"
}

for d in $DRILLS; do "drill_$d"; done
log ""
log "Results written to $OUT"
