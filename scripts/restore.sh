#!/usr/bin/env bash
# Restores one database from a backup directory: scripts/restore.sh <backup-dir> <database>
set -euo pipefail
DIR=$1; DB=$2
( cd "$DIR" && shasum -a 256 -c SHA256SUMS --ignore-missing )
OWNER=$(docker compose exec -T postgres psql -U postgres -tAc "SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname='$DB'")
docker compose exec -T postgres psql -U postgres -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='$DB' AND pid <> pg_backend_pid();" >/dev/null
docker compose exec -T postgres dropdb -U postgres --if-exists "$DB"
docker compose exec -T postgres createdb -U postgres -O "${OWNER:-postgres}" "$DB"
docker compose exec -T postgres pg_restore -U postgres -d "$DB" --no-owner --role="${OWNER:-postgres}" < "$DIR/$DB.dump"
echo "restored $DB from $DIR"
