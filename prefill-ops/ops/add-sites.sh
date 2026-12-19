#!/bin/sh
# Registers the public sites in Umami under the fixed ids their pages already send, so there is
# nothing to copy back. Writes to the database, so it needs no Umami password. Safe to run again.
# Run it after Umami's first start.
set -eu
pg="${POSTGRES_CONTAINER:-prefill-infra-postgres-1}"
admin="${POSTGRES_ADMIN:-prefill}"
docker exec -i "$pg" psql -v ON_ERROR_STOP=1 -U "$admin" -d umami <<'SQL'
INSERT INTO website (website_id, name, domain, user_id, created_by, updated_at)
SELECT s.id::uuid, s.name, s.domain, u.user_id, u.user_id, now()
FROM (VALUES
    ('2c1f4d10-7a51-4c1e-9a43-70a1f0d5a001', 'prefill.here', 'prefill.here'),
    ('2c1f4d10-7a51-4c1e-9a43-70a1f0d5a002', 'Notes landing', 'notes.prefill.here'),
    ('2c1f4d10-7a51-4c1e-9a43-70a1f0d5a003', 'Journal landing', 'journal.prefill.here'),
    ('2c1f4d10-7a51-4c1e-9a43-70a1f0d5a004', 'Tasks landing', 'tasks.prefill.here'),
    ('2c1f4d10-7a51-4c1e-9a43-70a1f0d5a005', 'Learn', 'learn.prefill.here')
) AS s (id, name, domain)
CROSS JOIN (SELECT user_id FROM "user" WHERE username = 'admin' AND deleted_at IS NULL) AS u
ON CONFLICT (website_id) DO NOTHING;
SQL
