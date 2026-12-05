#!/usr/bin/env bash
# Restores one database from a backup directory: scripts/restore.sh <backup-dir> <database>
# Objects are restored as the database owner; superuser-only extensions (pg_stat_statements) are
# skipped by pg_restore and created again as postgres afterwards.
set -euo pipefail
DIR=$1; DB=$2
( cd "$DIR" && shasum -a 256 -c SHA256SUMS --ignore-missing )
OWNER=$(docker compose exec -T postgres psql -U postgres -tAc "SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname='$DB'")
CID=$(docker compose ps -q postgres)
docker cp "$DIR/$DB.dump" "$CID:/tmp/$DB.dump"
docker compose exec -T postgres sh -c "pg_restore -l /tmp/$DB.dump | grep -v 'pg_stat_statements' > /tmp/$DB.list"
docker compose exec -T postgres psql -U postgres -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='$DB' AND pid <> pg_backend_pid();" >/dev/null
docker compose exec -T postgres dropdb -U postgres --if-exists "$DB"
docker compose exec -T postgres createdb -U postgres -O "${OWNER:-postgres}" "$DB"
docker compose exec -T postgres pg_restore -U postgres -d "$DB" --no-owner --role="${OWNER:-postgres}" --exit-on-error -L "/tmp/$DB.list" "/tmp/$DB.dump"
docker compose exec -T postgres psql -U postgres -d "$DB" -qc 'CREATE EXTENSION IF NOT EXISTS pg_stat_statements'
docker compose exec -T postgres rm -f "/tmp/$DB.dump" "/tmp/$DB.list"
echo "restored $DB from $DIR"
