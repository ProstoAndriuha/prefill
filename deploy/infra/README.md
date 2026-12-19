# Shared production infrastructure

The prefill-infra Compose project runs the public Caddy proxy and PostgreSQL 18.
The suite and operations projects use the external network `prefill-shared`.
Set `SHARED_NETWORK=prefill-shared` in the production suite release environment.
PostgreSQL uses `prefill-infra_pgdata`. Caddy stores certificates and settings
in `prefill-infra_caddy_data` and `prefill-infra_caddy_config`. Preserve these
external volumes across releases. Never start two database servers on the
same data directory.

## Deployment

Copy this directory to /opt/prefill-suite/infra on the host. Keep the existing
root-only .env (mode 0600) with POSTGRES_PASSWORD on the host. Changing that
value alone does not change the password in an initialized database.
Check the volume names, cluster version and network before starting on a new
host. External volumes must already exist and contain the intended data.
Only Caddy publishes ports.

```sh
cd /opt/prefill-suite/infra
docker compose config -q
docker compose up -d --wait
docker compose ps
chmod 0755 backup-db.sh
install -m 0644 prefill-backup /etc/cron.d/prefill-backup
```

For routing edits, validate the candidate with the same Caddy image before
writing the bind-mounted Caddyfile in place. If the file was replaced by a
rename, recreate only Caddy so Docker picks up the new inode. For in-place edits:

```sh
docker compose exec -T caddy caddy validate --config /etc/caddy/Caddyfile
docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile
```

## Recovery

Cron runs backup-db.sh daily at 03:17 server time. It writes PostgreSQL
custom archives for prefill (all schemas) and bugsink under /root/backups
with a 14-day retention setting. The separate operations job at 03:37 covers
Umami and Bugsink. These are local database backups. Preserve database roles,
service credentials, Caddy data and object storage separately.

Test a dump using pg_restore --exit-on-error in a disposable PostgreSQL 18
cluster with the corresponding roles. Verify account counts and application
schemas before switching traffic. Keep the existing volume intact during
recovery. The migration snapshot, including roles, archived deployments and
container metadata, is restricted to root under /root/prefill-infra-migration.
It contains secrets and must stay out of Git.
