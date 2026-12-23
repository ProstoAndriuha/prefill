# Suite deployment candidate

This configuration is for staging review. It does not publish ports, create
a database, change the shared proxy or deploy the separate Workers. There is
no automatic push or deployment on commit.

The [shared infrastructure](infra/README.md) runs Caddy and PostgreSQL separately from application releases.

## Configuration

Build from the repository root with `pnpm install --frozen-lockfile` and
`pnpm build`. The single React entry in `dist/app` loads the requested
product. The web container serves it on port 8101. Use the root `deploy/web.Dockerfile` and `deploy/api.Dockerfile` for the suite. The historical per-product Dockerfiles assume separate checkouts and lack the shared workspace files. Keep all seven product
prefixes, including `/notes/assets/` for shared bundles. Product icons,
manifests and service workers retain their original URLs. The three
standalone marketing pages still use ports 8201–8203. Set
`NOTES_VITE_SENTRY_DSN`, `JOURNAL_VITE_SENTRY_DSN` and
`TASKS_VITE_SENTRY_DSN` separately when reporting is enabled. Configure
the existing tracker origin on the web container.

Set `PREFILL_CONFIG_DIR` to a directory outside the checkout readable by UID
10001. Preserve all five service files, database URLs, roles, schema names,
object prefixes, encryption settings, authentication secrets, app IDs,
billing, mail, push and proxy settings. Never reuse preview settings. See [Loops setup](loops.md) for account email and Learn subscriptions.

| File | APP_ID | Existing default schema | API mount |
| --- | --- | --- | --- |
| accounts.env | omit | prefill_accounts | /accounts |
| notes.env | notes | prefill_notes | /notes |
| drive.env | drive | prefill_drive (explicit) | /drive |
| journal.env | journal | prefill_journal | /journal |
| tasks.env | tasks | prefill_tasks | /tasks |

The suite binds once, using `PREFILL_BIND_ADDR` or the Accounts
`BIND_ADDR` (default `127.0.0.1:8090`). In Docker use `0.0.0.0:8090` on
the private network with no host port published. Old product bind settings
are ignored by the combined binary. Leave them intact for rollback.
The edge sends sign-in, account and billing requests to `/accounts/api/…`
and adds the product header. Docs, Sheets and Books use `/drive/api/…`. Other
product API paths keep their prefix. Internal endpoints are loopback-only
and require the existing shared token.

In Accounts `APPS`, preserve all public URLs and the four existing inventory
registrations for Notes, Drive, Journal and Tasks. For example, the Notes
entry can remain `notes=https://prefill.here/notes|http://127.0.0.1:8080`.
The combined API rewrites registered internal addresses and product
`ACCOUNTS_URL` values in memory to its own listener. Docs, Sheets and Books have
no independent inventory URL. Add `books=https://prefill.here/books` to the
existing comma-separated `APPS` value. No records, objects or schemas need to move.

For Books, all replicas must use the same Drive `DATABASE_URL` and
`DATABASE_SCHEMA`. Confirm migrations 0016–0018 applied before exposing the
Books routes. Check [catalog operations](../tasks/dynamic-discovery.md) for
refresh, cache limits and recovery. Validate the `/books` handlers from
`deploy/infra/Caddyfile` on the origin before publishing `prefill-home` with
`npm run deploy` in that directory. Verify the apex shell, service worker,
manifest and authenticated discovery on `https://prefill.here/books/`.

## Checks before cutover

1. Use a staging network for SHARED_NETWORK and isolated data and credentials.
   Validate with `docker compose -f deploy/compose.yml config -q`. Build both
   images there. Compare the existing migration ledgers with the embedded SQL.
2. Generate edge rules with `node scripts/edge.mjs`. Review them against the
   live configuration. Replace the existing product snippets and redirects
   together, preserving unrelated routes. Keep internal endpoints private.
3. Rehearse restoring database and encrypted object backups together. Verify
   sign-in, vault recovery, legacy offline sync, upload retries, sharing,
   quotas, reminders, provider webhooks and the backup and reporting jobs.
   Update jobs that refer to old container names. The new CLI accepts
   `prefill-api stats /config/accounts.env` and `prefill-api vapid-keys`.
4. Avoid running two copies of cleanup, reminders or billing workers on the
   same data. At an approved cutover, drain traffic and stop old workers
   before starting the replacement. Verify all routes before reopening.
   Keep the previous hashed JavaScript and CSS bundles available at their original URLs for open tabs during the rollout. Retain the previous images, settings and proxy config. If checks fail,
   stop the replacement before restoring the old stack. Verify schema
   compatibility before restarting any previous binary. Never overwrite
   post-cutover writes with a stale backup.

## Local Docker rehearsal

Run from the repository root with Docker Compose, Node, pnpm, AWS CLI and
Playwright with Chromium installed. Set PLAYWRIGHT_MODULE and CHROMIUM_BIN
if the browser tools are outside the default search paths. The local overlay
uses a dedicated network, a separate Postgres cluster with five roles, RustFS
and Mailpit. Only ports 19505–19507 on loopback are published.

```sh
pnpm install --frozen-lockfile
sh scripts/stage.sh build
sh scripts/stage.sh up
sh scripts/stage.sh test
sh scripts/stage.sh mail
sh scripts/stage.sh stop
```

The browser test creates disposable records and permanently deletes only its
own test upload. The API test signs local subscription events and checks the
reminder worker with no recipients. The mail step restarts the API and edge
with verification required, captures SMTP locally and exercises recovery.
Run the up step again to return to browser test mode. The stop step leaves
test data and configuration in place. Keep the ignored .preview directory
private and use only synthetic accounts. Never point this overlay at live
databases, payment credentials or storage.
