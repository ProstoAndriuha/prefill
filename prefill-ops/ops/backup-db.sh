#!/bin/sh
# Daily: dumps the bugsink and umami databases. Keeps 14 days in /root/backups.
set -eu
umask 077
pg="${POSTGRES_CONTAINER:-prefill-infra-postgres-1}"
admin="${POSTGRES_ADMIN:-prefill}"
dir="${BACKUP_DIR:-/root/backups}"
keep="${BACKUP_KEEP_DAYS:-14}"
mkdir -p "$dir"
for name in bugsink umami; do
  file="$dir/ops-$name-$(date -u +%Y%m%d-%H%M%S).dump"
  docker exec "$pg" pg_dump -U "$admin" -d "$name" -Fc > "$file.part"
  # A backup that cannot be listed is not a backup.
  docker exec -i "$pg" pg_restore --list < "$file.part" > /dev/null
  mv "$file.part" "$file"
  echo "$(date -u +%FT%TZ) saved $file ($(wc -c < "$file") bytes)"
done
find "$dir" -name 'ops-*.dump' -mtime +"$keep" -delete
