#!/bin/bash
# Retain the existing backup names for monitoring and recovery.
set -euo pipefail
umask 077
pg=${POSTGRES_CONTAINER:-prefill-infra-postgres-1}
dir=${BACKUP_DIR:-/root/backups}
keep=${BACKUP_KEEP_DAYS:-14}
stamp=$(date -u +%Y%m%d-%H%M%S)
mkdir -p "$dir"
cd "$dir"
part=
trap 'if [[ -n "$part" ]]; then rm -f -- "$part"; fi' EXIT

dump() {
  local file="$2-$stamp.dump"
  part=$(mktemp "./$file.part.XXXXXX")
  docker exec "$pg" pg_dump -U prefill -d "$1" -Fc > "$part"
  docker exec -i "$pg" pg_restore --list < "$part" >/dev/null
  mv "$part" "$file"
  part=
  echo "$(date -u +%FT%TZ) saved $dir/$file ($(wc -c < "$file") bytes)"
}

dump prefill db
dump bugsink errors
find . -maxdepth 1 -type f \( -name 'db-*.dump' -o -name 'errors-*.dump' \) -mtime +"$keep" -delete
