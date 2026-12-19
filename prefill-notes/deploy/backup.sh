#!/usr/bin/env bash
# Back up one product schema (Notes by default, or Drive with DATABASE_SCHEMA=prefill_drive):
# one compressed, restorable file per run, old ones pruned.
#
#   DATABASE_URL=postgres://… ./deploy/backup.sh [dir]        (pg_dump on this machine)
#   PG_CONTAINER=prefill-infra-postgres-1 ./deploy/backup.sh   (pg_dump inside a Postgres container)
#
# The dump holds only ciphertext and account rows, so a leaked backup is no worse than a leaked
# database, but still keep it private. Run it daily from cron for both schemas and copy the
# folders off the machine (R2, another host). KEEP is how many files to keep, default 14.
set -euo pipefail
dir="${1:-./backups}"
schema="${DATABASE_SCHEMA:-prefill_notes}"
keep="${KEEP:-14}"
prefix=notes
if [[ "$schema" == *drive ]]; then
  prefix=drive
fi
umask 077
mkdir -p "$dir"
out="$dir/$prefix-$(date -u +%Y%m%dT%H%M%SZ).dump"

if [[ -n "${PG_CONTAINER:-}" ]]; then
  : "${PG_USER:?set PG_USER and PG_DB with PG_CONTAINER}" "${PG_DB:?}"
  docker exec -i "$PG_CONTAINER" pg_dump -U "$PG_USER" -d "$PG_DB" --schema="$schema" -Fc > "$out.part"
else
  : "${DATABASE_URL:?set DATABASE_URL (or PG_CONTAINER, PG_USER, PG_DB)}"
  pg_dump "$DATABASE_URL" --schema="$schema" -Fc > "$out.part"
fi
mv "$out.part" "$out"
chmod 600 "$out"
echo "wrote $out ($(wc -c < "$out" | tr -d ' ') bytes)"

# keep the newest $keep dumps
ls -1t "$dir"/"$prefix"-*.dump 2>/dev/null | tail -n +"$((keep + 1))" | while read -r old; do rm -f -- "$old"; echo "pruned $old"; done
