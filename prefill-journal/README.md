# prefill Journal

Journals that feel like paper, and a server that can't read them. Pages, photos and files are
encrypted in your browser before they're synced. Open source, and you can run your own server.

Part of prefill, built on the same stack as prefill Notes. One prefill account and one plan
cover every prefill app; sign-in, plans and billing live in
[prefill-accounts](https://github.com/sahil0x01/prefill-accounts).

## What's here

| Path | What |
| --- | --- |
| `apps/landing-web` | The landing page at `/` for visitors (React, Vite, Tailwind v4). `pnpm dev:landing`, on :5186 |
| `apps/journal-web` | The Journal app (React 19, Vite, Tailwind v4). Crypto runs in a Web Worker with libsodium |
| `apps/journal-api` | Sync and file storage API (Rust, Axum, sqlx, Postgres) |
| `deploy/compose.yml` | A local Postgres for development |
| `deploy/compose.prod.yml` | Production: app + API on the shared VPS network |

## Database: one Postgres, one schema per product

Journal keeps its tables in schema `prefill_journal` of the shared prefill Postgres, reached
through its own login, which owns that schema and nothing else. The API sets `search_path`
to `DATABASE_SCHEMA` (default `prefill_journal`) on every connection and runs its migrations
on startup.

One-time setup on the shared Postgres, as a superuser:

```sql
CREATE ROLE prefill_journal LOGIN PASSWORD '<strong password>';
CREATE SCHEMA prefill_journal AUTHORIZATION prefill_journal;
```

## Run locally

```bash
cp .env.example .env
docker compose -f deploy/compose.yml up -d postgres   # Postgres on localhost:5435
docker exec -i prefill-journal-postgres-1 psql -U prefill -d prefill <<'SQL'
CREATE ROLE prefill_journal LOGIN PASSWORD 'prefill_journal_dev';
CREATE SCHEMA prefill_journal AUTHORIZATION prefill_journal;
SQL

# Sign-in comes from the shared account service: run prefill-accounts on :8090 too (see its
# README), with Journal in its APPS and the same INTERNAL_TOKEN as this .env.
cargo run -p journal-api     # API on :8082, runs migrations in prefill_journal
pnpm install && pnpm dev     # the app on :5182; proxies /api/auth, /api/account, /api/billing to :8090, the rest to :8082
```

The ports differ from Notes (5434, 8080, 5181), so both can run side by side.

## What it does

- **Layout.** Journals and their days in a sidebar, one page in a single column, and a status
  bar, laid out like prefill Notes. It opens on today's page; T gets back to it.
- **Journals and pages.** One dated page a day, in a journal with a cover, paper and page budget.
  A full journal moves to the shelf and the next volume carries on. Five pens; keys 1 to 5.
- **Browse.** Calendar (month and year), search across every page (Ctrl or Cmd+K, also dates
  like "last friday"), and On this day in the sidebar. Search runs on this device only.
- **Prints.** Photos, video, sound and files are stuck onto a page as prints: press P, drop a
  file on the page, or paste. Each is encrypted in the browser; files go to object
  storage, never the database, when it's set up. Photos are resized before encrypting and shown dithered black and
  white unless the journal is in colour (the original is kept). A print develops while it
  uploads, can be dragged, tilted by its corner, captioned (the caption is its alt text), and
  printed as Instant, 4×6 or a strip, held by tape, corners or a clip. Four to a page.
- **Undo and redo.** Ctrl or Cmd Z and Shift Z, or the two arrows, for writing and drawing, while
  the journal is open.
- **Doodles.** D draws on the page, E erases. Lines snap to a 2 px grid. A stylus always draws.
- **Settings.** Open on today or the ribbon page, defaults for new journals, On this day, week
  start, default pen, text size, colour photos, animations, theme, lock
  after a while without use, and hiding the page when the window loses focus. Kept in an
  encrypted record, so they follow you across devices (the theme stays per device).
- **Export and import.** Export everything as a zip made on the device: Markdown, one file per
  day, with the original photos and files and each doodle as SVG. Import Markdown or text files
  that have a date in their name.
- **Phones, tablets, install.** On a phone the list and the page take turns (swipe a page to
  turn it), and a service worker lets it install as an app.

## Tests

```bash
cargo test -p journal-api    # API units
pnpm test                    # real libsodium vault; dates, search, prints, doodles, export
```

## How it works

**Accounts and keys.** Journal has no accounts of its own. Sign-in, the encrypted key
bundle, email verification, recovery, sessions, the plan and billing belong to the shared
prefill account ([prefill-accounts](https://github.com/sahil0x01/prefill-accounts)), the same
one Notes and Tasks use. Zero-knowledge holds as in Notes: the browser turns the password into
keys with Argon2id, sends only the **auth key**, and keeps the **wrap key**; a random **account
key** encrypts everything and is stored wrapped twice, by the wrap key and by a **recovery key**.
Unlocked keys live only in the Web Worker and are never saved.

The Journal API checks each session with the account service (`GET /internal/session`, cached
for 15 seconds). **Storage is one total across every prefill app:** before a write grows what
Journal stores, the API reserves the bytes there (`POST /internal/usage`), which checks the
plan's limit under a lock on the account. Failed writes, shrinking and deleting give bytes back,
and are always allowed. Every hour the API recounts what each person stores here and sends the
totals (`PUT /internal/usage`). When an account is deleted, the account service calls
`POST /internal/purge` here, which removes that person's records and files.

| Setting | |
| --- | --- |
| `ACCOUNTS_URL` | The account service, e.g. `http://accounts-api:8090` |
| `INTERNAL_TOKEN` | 32+ characters, the same value as in prefill-accounts |
| `APP_ID` | `journal` (the default) |

**Records.** Everything a person writes is a *record*: an id, a version and a blob. A
journal (its name, cover, binding, paper, size), a day's page and a photo are all inside the
ciphertext, sealed with the account key and bound to the record id. The server sees neither
content nor structure: not which journal a page belongs to, not its date.

| Endpoint | |
| --- | --- |
| `GET /api/records?since=N` | Encrypted records changed after change-feed position N (paged) |
| `PUT /api/records/{id}` `{base_version, ciphertext}` | Create (`base_version` 0) or update; `409 version_conflict`, `402 storage_full`, `403 email_unverified` |
| `DELETE /api/records/{id}?base_version=N` | Delete a record and free its storage |

**Files in object storage (Cloudflare R2).** Optional, as in Notes: set `R2_ACCOUNT_ID` (or
`R2_ENDPOINT`), `R2_BUCKET`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` and large files are
encrypted in the browser and uploaded straight to the bucket over short-lived signed URLs.
Without them, files stay inside records (25 MB cap).

**Plans.** One prefill plan covers every app, monthly or yearly, beside a free tier; plans
differ only in storage, counted across all apps. Plans and Polar billing live in prefill-accounts.

## Deploy

Production runs on the prefill VPS at <https://prefill.here/journal/>, next to the other
stacks. Journal is built with `/journal/` as its base path; the shared Caddy strips that prefix
and the old `journal.prefill.here` address redirects to the new path. Journal brings no Caddy
or Postgres of its own:

- `deploy/compose.prod.yml` runs `journal-app` (static files behind a small Caddy with a strict
  CSP, `deploy/app.Caddyfile`) and `journal-api` on the infrastructure stack's network.
- Sign-in, plans and billing are the shared account service, `accounts-api`, on the same network.
- Import the `prefill_journal` snippet from `deploy/shared-caddy.Caddyfile` inside the
  `prefill.here` site block of the shared Caddyfile: `/journal/*` goes (prefix stripped) to
  `accounts-api` for auth/account/billing, to `journal-api` for other `/api/*`, to Bugsink for
  `/bugs/*`, and to `journal-app` for everything else. The edge in front of `prefill.here` must
  send `/journal` and `/journal/*` to this VPS.

On the server, `/opt/prefill-journal/.env` (mode 600) holds
`DATABASE_URL=postgres://prefill_journal:<password>@postgres:5432/prefill` and `INTERNAL_TOKEN`
(the same value as the account service's). Deploy prefill-accounts first.

```bash
cd /opt/prefill-journal && git pull --ff-only
docker compose --env-file .env -f deploy/compose.prod.yml up -d --build
curl -fsS https://prefill.here/journal/api/health
```

**Backups.** `deploy/backup.sh` dumps the Journal schema and keeps the newest 14;
`deploy/restore-check.sh` restores one into a throwaway database and counts what came back.

## License

MIT. See [LICENSE](LICENSE).
