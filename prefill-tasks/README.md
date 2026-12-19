# prefill Tasks

Tasks and lists, and a server that can't read them. Every task is encrypted in your browser
before it's saved. One prefill account signs in to Tasks, Notes and Journal, and one plan
covers all of them.

## Layout

| Path | |
| --- | --- |
| `apps/landing-web` | The landing page at `/` for visitors (React, Vite, Tailwind v4). `pnpm dev:landing`, on :5187 |
| `apps/tasks-web` | The Tasks app (React 19, Vite, Tailwind v4). Crypto runs in a Web Worker with libsodium. Installable as a PWA on phones, tablets and desktops |
| `apps/tasks-api` | Sync and file storage API (Rust, Axum, sqlx, Postgres). No accounts or billing of its own |
| `deploy/` | Production compose file, Caddy site blocks, backup scripts |

The stack is the same as prefill Notes and prefill Journal. Sign-in, the plan, billing and
the storage count live in the shared **prefill account service**
([prefill-accounts](https://github.com/sahil0x01/prefill-accounts)).

## Database

Tasks keeps its tables in schema `prefill_tasks` of the shared prefill Postgres, reached
through its own login role. The API sets `search_path` to `DATABASE_SCHEMA` (default
`prefill_tasks`) on every connection and runs its migrations there. There are two tables,
`records` and `blobs`, and no users table: a person is the account service's user id.

```sql
CREATE ROLE prefill_tasks LOGIN PASSWORD '<strong password>';
CREATE SCHEMA prefill_tasks AUTHORIZATION prefill_tasks;
```

## Development

```bash
cp .env.example .env
docker compose -f deploy/compose.yml up -d          # Postgres on :5436
docker exec -i prefill-tasks-postgres-1 psql -U prefill -d prefill <<'SQL'
CREATE ROLE prefill_tasks LOGIN PASSWORD 'prefill_tasks_dev';
CREATE SCHEMA prefill_tasks AUTHORIZATION prefill_tasks;
SQL
cargo run -p tasks-api       # API on :8083, runs migrations in prefill_tasks
pnpm install && pnpm dev     # the app on :5183
```

Sign-in needs the account service running too (`ACCOUNTS_URL`, default
`http://127.0.0.1:8090`). The dev server splits `/api` the way production's Caddy does:
`/api/records`, `/api/blobs` and `/api/health` go to Tasks, everything else under `/api` to
the account service (set `ACCOUNTS_DEV_URL` to move it). Ports differ from Notes and
Journal, so all three can run side by side.

## Tests

```bash
cargo test -p tasks-api      # API units
TEST_DATABASE_URL=postgres://prefill@localhost:5436/prefill cargo test -p tasks-api
                             # also the storage-limit tests, against a real Postgres and a
                             # stand-in account service
pnpm test                    # real libsodium: login, password change, recovery
```

## How it works

**Accounts and keys.** The same zero-knowledge scheme as Notes and Journal, run by the account
service. The browser turns the password into keys with Argon2id; only the auth key is sent.
A random account key encrypts everything and is stored wrapped twice, by the wrap key and by
the recovery key. Unlocked keys live only in the Web Worker. The account service sets the
`session` cookie for the prefill domain, so one sign-in covers every app; Tasks' API asks
the account service whose session it is (cached for 30 seconds).

**Records.** Everything is a *record*: an id, a version and a ciphertext. A list, a task with
its subtasks, a tag and a saved view are all inside the ciphertext, sealed with the account
key and bound to the record id. The server sees neither content nor structure: not which list
a task is in, not its due date.

| Endpoint | |
| --- | --- |
| `GET /api/records?since=N` | Encrypted records changed after change-feed position N (paged) |
| `PUT /api/records/{id}` `{base_version, ciphertext}` | Create (`base_version` 0) or update; `409 version_conflict`, `413 storage_full`, `403 email_unverified` |
| `DELETE /api/records/{id}?base_version=N` | Delete a record and free its storage |
| `POST /api/blobs` … | Attached files, encrypted and uploaded straight to R2 (optional) |

**Storage and the plan.** One plan covers every prefill app, so the limit is account-wide and
only the account service can enforce it. Tasks keeps no counter of its own:

1. Before a write that grows what someone stores, Tasks holds a per-person lock and
   *reserves* the extra bytes with the account service. A full account gets `413
   storage_full` and nothing is written. If the account service can't be reached, the write
   is refused (`503`) rather than written uncounted.
2. If the write then fails, the reservation is given back.
3. After a write that shrinks or deletes, Tasks *releases* the freed bytes. Shrinking and
   deleting always work, even on a full account.
4. Every hour Tasks sends the exact total it holds for everyone it has stored anything for,
   including people who have since deleted it all, so a lost message can't leave the count
   wrong for long.

The tests in `apps/tasks-api/src/limit_tests.rs` cover each of these, plus storage used in
other apps counting against the same limit, and parallel writes that can't overshoot it.

### The account service contract

Tasks uses the shared `prefill-account` crate from
[prefill-accounts](https://github.com/sahil0x01/prefill-accounts), the same client Notes and
Journal use, so the contract lives in one place. Over the private network, with
`Authorization: Bearer {INTERNAL_TOKEN}`:

| Call | Answer |
| --- | --- |
| `GET /internal/session` with `X-Prefill-Session: <cookie value>` | The account, its email status and its plan; `401` if unknown |
| `POST /internal/usage` `{user_id, app: "tasks", delta, op_id}` | `{used, limit, app_used}`; `413 storage_full`, `403 email_unverified`. A retried `op_id` counts once |
| `PUT /internal/usage` `{app: "tasks", totals: [{user_id, bytes}]}` | The hourly recount; fixes any count that drifted |

What Tasks answers for the account service (same bearer token; never routed publicly):

| Call | |
| --- | --- |
| `POST /internal/purge` `{user_id}` | Deletes everything Tasks holds for that person (account deletion) |

## Reminders

Everything about a task is encrypted on the device, except one thing a reminder can't do without:
when to send it. The app tells the server a time for a record id (`PUT /api/reminders/{id}`), and
each device that turns on notifications registers its Web Push endpoint
(`POST /api/push/subscriptions`). Every 30 seconds the server sends an *empty* push, signed with
its VAPID key, to the devices of anyone with a reminder due. Empty means there is nothing to
encrypt and nothing to leak: the service worker shows "A task is due" and opens Today.

- Only the browsers' own push services are accepted as endpoints, so a subscription can't make
  the server call anywhere else.
- A reminder can only be set on a record its owner has; deleting the record deletes it.
- Reminders are not storage and don't count toward the plan.
- `VAPID_PRIVATE_KEY` turns sending on; `cargo run -p tasks-api -- vapid-keys` makes one.
- On iPhone and iPad, web notifications work once the app is added to the Home Screen.
- Settings lists the devices that get reminders: each can be paused or removed, and "Send a test"
  pushes to them now. A device's name ("Safari on iPhone") is the only other thing stored.
- Quiet hours and the time for date-only tasks are applied on the device, before the time is
  sent, so the server never learns them either.
- A notification's snooze buttons call `POST /api/reminders/snooze`, which brings back whatever
  was sent in the last 30 minutes at the new time. The service worker can't read the encrypted
  settings, so the app copies just the snooze choices into the worker's own cache.

## Settings

App settings (default list, week start, clock, when finished tasks leave, tags on rows, reminder
defaults) are one more encrypted record, so they follow the account to every device. The theme
is per device. Account, security and billing parts talk to the shared prefill account service.
Import and export use a plain JSON file; import adds and never replaces.

## Files and places

- **Files (F).** Encrypted in the worker (`sealBlob`), reserved against the account's storage,
  then put in R2 over a signed URL. Removing one deletes it at once; deleting a task deletes its
  files when Undo is gone (a closed tab finishes the job next time it opens). A repeating task's
  files move on to the next one; a duplicate and an import don't take files.
- **Place reminders (O).** Arrive or leave, 100/250/500 m, "only the first time". Places are
  saved by name in the encrypted settings record, from this device's location; the coordinates
  stay inside encrypted records. The server never learns them. They're meant to be watched by the
  phone app; the web app only stores them.

## Production

Production runs on the prefill VPS at <https://prefill.here/tasks/>, next to the other stacks.
Tasks is built with `/tasks/` as its base path; the shared Caddy strips that prefix and the old
`tasks.prefill.here` address redirects to the new path. Tasks brings no Caddy or Postgres of
its own:

- `deploy/compose.prod.yml` runs `tasks-app` (static files behind a small Caddy with a strict
  CSP, `deploy/app.Caddyfile`) and `tasks-api` on the infrastructure stack's network.
- Import the `prefill_tasks` snippet from `deploy/shared-caddy.Caddyfile` inside the
  `prefill.here` site block of the shared Caddyfile: `/tasks/*` goes (prefix stripped) to
  `tasks-api` for records/files/reminders/push, to `accounts-api` for auth/account/billing, to
  Bugsink for `/bugs/*`, and to `tasks-app` for everything else. `/internal/*` is never routed.
  The edge in front of `prefill.here` must send `/tasks` and `/tasks/*` to this VPS.

On the server, `/opt/prefill-tasks/.env` (mode 600) holds `DATABASE_URL`, `ACCOUNTS_URL`
(default `http://accounts-api:8090`) and `INTERNAL_TOKEN` (the same one the account service
has), plus the optional Bugsink and R2 settings in `.env.example`.

```bash
cd /opt/prefill-tasks && git pull --ff-only
docker compose --env-file .env -f deploy/compose.prod.yml up -d --build
curl -fsS https://prefill.here/tasks/api/health
```

**Backups.** `deploy/backup.sh` dumps the Tasks schema and keeps the newest 14;
`deploy/restore-check.sh` restores one into a throwaway database and counts what came back.

## License

MIT. See [LICENSE](LICENSE).
