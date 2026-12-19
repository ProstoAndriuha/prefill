# prefill

Zero-knowledge everyday apps: the server stores and syncs your data but can't read it. Notes comes first.

## What's here

| Path | What |
| --- | --- |
| `apps/landing-web` | Notes landing page with get-started and sign-in links (React, Vite, Tailwind v4) |
| `apps/notes-api` | Sync and file storage API (Rust, Axum, sqlx, Postgres). Sign-in, plans and billing are the shared prefill account ([prefill-accounts](https://github.com/sahil0x01/prefill-accounts)) |
| `apps/demo-video` | Hero demo video (Remotion), built from the Notes design. `pnpm --filter @prefill/demo-video render` writes the MP4, WebM and poster into `apps/landing-web/public/demo`; `stills` writes the screenshots |
| `deploy/compose.yml` | A local Postgres for development |
| `deploy/compose.prod.yml` | Production: landing page + API on the shared VPS network |

## Database: one Postgres, one schema per product

prefill doesn't run a Postgres per product. Every product uses the same Postgres
server, and keeps its tables in its own schema, reached through its own login:

| Product | Schema | Login |
| --- | --- | --- |
| Accounts, plans and billing (prefill-accounts) | `prefill_accounts` | `prefill_accounts` |
| Notes (notes, files and waitlist) | `prefill_notes` | `prefill_notes` |

The API sets `search_path` to its schema (`DATABASE_SCHEMA`, default `prefill_notes`) on
every connection, so its tables and sqlx's `_sqlx_migrations` history live there and
never in `public` or another product's schema. Migrations run on startup. If the
schema is missing and the login is allowed to create it, the API creates it.

One-time setup on the shared Postgres, as a superuser:

```sql
CREATE ROLE prefill_notes LOGIN PASSWORD '<strong password>';
CREATE SCHEMA prefill_notes AUTHORIZATION prefill_notes;
```

The login owns its schema and nothing else, so it can't read or change other products' tables.

## Tests

```bash
cargo test -p notes-api                    # API units
pnpm --filter @prefill/notes-web test      # real libsodium: login, password change, recovery
```

## Run locally

The dev Postgres stands in for the shared one, with the same login and schema:

```bash
cp .env.example .env
docker compose -f deploy/compose.yml up -d postgres   # Postgres on localhost:5434
docker exec -i prefill-postgres-1 psql -U prefill -d prefill <<'SQL'
CREATE ROLE prefill_notes LOGIN PASSWORD 'prefill_notes_dev';
CREATE SCHEMA prefill_notes AUTHORIZATION prefill_notes;
SQL
```

Then set `DATABASE_URL=postgres://prefill_notes:prefill_notes_dev@localhost:5434/prefill` in `.env` and:

Sign-in comes from the shared account service, so run [prefill-accounts](https://github.com/sahil0x01/prefill-accounts)
on `127.0.0.1:8090` too (see its README), with Notes in its `APPS` and the same `INTERNAL_TOKEN`
as this `.env`. The app's dev server sends `/api/auth`, `/api/account` and `/api/billing` there.

```bash
cargo run -p notes-api              # API on :8080, runs migrations in prefill_notes
pnpm install && pnpm dev:landing       # landing page on :5180, proxies /api
pnpm dev:notes                         # the app on :5181, proxies /api
```

## Accounts, plans and billing

Notes has no accounts of its own. Sign-in, the encrypted key bundle, email verification,
recovery, sessions, the plan and billing all belong to the shared prefill account
([prefill-accounts](https://github.com/sahil0x01/prefill-accounts)), one account and one plan
for every prefill app (Notes, Journal, Tasks, Drive, Docs and Sheets). Its README documents the whole API. On the same
host, the shared Caddy sends `/api/auth/*`, `/api/account`, `/api/account/*`, `/api/billing` and `/api/billing/*` to it, and the
session cookie (`prefill_session`, set for `prefill.here`) works on every prefill app.

Zero-knowledge still holds: the browser turns the password into keys with Argon2id and splits
the result in two. Only the **auth key** is sent; the **wrap key** never leaves the browser. A
random **account key** encrypts everything the user owns and is stored wrapped twice, by the wrap
key and by a **recovery key**. All of this runs in a Web Worker (`apps/notes-web/src/crypto`).

How the Notes API uses the account:

- Each request's session is checked with the account service (`GET /internal/session`, cached for
  15 seconds), through the `prefill-account` crate.
- **Storage is one total across every app.** Before a write grows what Notes stores, the API
  reserves the bytes with the account service (`POST /internal/usage`), which checks the plan's
  limit under a lock on the account, counting every app. A failed write gives the bytes back;
  shrinking and deleting always give bytes back and are always allowed. Each reservation carries
  an id, so a retry is counted once. Unverified accounts can't add data (`403 email_unverified`).
- Every hour the API recounts what each member really stores here and sends the totals
  (`PUT /internal/usage`), which corrects any count that drifted.
- Deleting an account calls `POST /internal/purge` here, which removes that person's records and
  files (and the R2 objects).

| Endpoint | |
| --- | --- |
| `GET /api/records?since=N` | Encrypted records changed after change-feed position N (paged) |
| `PUT /api/records/{id}` `{base_version, ciphertext}` | Create (`base_version` 0) or update a record; `409 version_conflict`, `402 storage_full`, `403 email_unverified` |
| `DELETE /api/records/{id}?base_version=N` | Delete a record and free its storage |
| `POST /internal/purge` `{user_id}` | Account service only (bearer `INTERNAL_TOKEN`): delete everything this person stored in Notes |

| Setting | |
| --- | --- |
| `ACCOUNTS_URL` | The account service, e.g. `http://accounts-api:8090` |
| `INTERNAL_TOKEN` | 32+ characters, the same value as in prefill-accounts |
| `APP_ID` | `notes` (the default) |

Migration `0011_shared_accounts` moved Notes onto the shared account: the old account tables are
kept, renamed `legacy_*`, and are no longer used.

**Notebooks and pages.** Everything a person writes is a *record*: an id, a version and a
blob. A notebook, a page, its title and which notebook it sits in are all *inside* the
ciphertext, sealed with the account key and bound to the record id, so the server sees
neither content nor structure. Writes name the version they started from; if another device
saved first the server answers `409`, the browser keeps the other device's version and saves
the local text as a "(conflicted copy)" page, so a typed word is never lost. Storage counts
the ciphertext bytes, checked under a row lock so two writes can't both squeeze under the
limit; shrinking and deleting are always allowed, even when full. Deleted records keep a row
(so other devices hear about it) but drop their bytes.

**The editor.** A TipTap rich text editor. The stored format is still plain markdown, so
pages stay portable and old pages open unchanged: headings, bold, italic, strike, code and
code blocks, links, bullet / numbered / task lists, quotes and rules. There is no toolbar: type `/` for a command menu (filters as you type, arrows and Enter to pick), use the
usual shortcuts, or markdown typed inline. Only `http`, `https` and `mailto` links are live,
and pasted or typed HTML is cut down to what the editor's schema allows. A change that
arrives from another device replaces the open page. Search runs in the browser over the
decrypted notes, so the server never sees a query. Export downloads a page, or everything, as markdown, built in the
browser.

**Folders, tabs and splits.** The sidebar is a tree of folders nested to any depth, with pages
inside them or at the top level. Right-click anywhere (a folder, a page, empty space) for
new page / new folder / rename / duplicate / export / delete; names are typed in place, F2
renames and Del deletes. Drag pages and folders onto a folder (or empty space for the top
level) to move them; dropping a folder into itself is refused. Opened pages become tabs.
Panes split right or down to any depth (up to six), like a code editor: the layout is a tree,
so a column can sit inside a row. Drag the divider between panes, or the edge of the sidebar,
to resize (arrow keys nudge, double-click resets); both are remembered, along with the open
tabs, in `localStorage` (page ids only, cleared on log out). Tabs work like a browser's: pin
(pinned tabs sit first and survive "close others"), reorder by dragging, drag onto another
pane's tab bar to move, or onto a pane's edge to split there; middle-click closes; the tab
menu has close others / to the right / all, reopen closed tab, split, show in sidebar, copy
path and export. Shortcuts: Ctrl/⌘ \\ split right (⇧ for down), Alt W close, Alt ⇧ T reopen,
Alt P pin, Alt N new page, Alt B sidebar, Alt [ and ] previous/next tab, Alt 1-9 jump to a tab.

**Drawings.** A page can be a drawing board (new drawing: sidebar, `Alt D`), on an infinite,
zoomable dot grid. Rectangles, ellipses and diamonds with text, lines and arrows (glued to shapes,
re-routed at right angles or straight, dashed, labelled), pen, text, sticky notes and images.
Stroke colour, fill, width and style from the properties panel; select, marquee, resize, copy and
paste, duplicate, group, lock, align and distribute, layer order, eraser, snap-to-grid, undo and
redo, export to PNG or SVG. Keys: V H R D O A L P T S I E, Del, ⌘Z, ⌘C/⌘X/⌘V, ⌘D, ⌘G, ⇧⌘L, ⇧1 fit,
G grid, Q keep tool.

A drawing is JSON in the page body (`notes/draw.ts` is the pure model, `screens/Canvas.tsx` the
board), so it is encrypted, versioned and synced like a text page. Images are separate encrypted
records the drawing points to, so a drawing stays small however many pictures it holds. There is no
size cap beyond the plan's storage; pictures nothing refers to are cleaned up after a day. Type
`/` in a text page to embed a drawing (saved as a `::drawing[id]` line); the embed is a live,
theme-coloured preview that opens the drawing on click.

**Files and PDFs.** Drop or paste any file into a text page (a `::file[id]` block: pictures, video
and audio play in place; other files get a download card) or onto a drawing (a file card; double-click
opens it). Each file is one more encrypted record, kept in object storage (see below; without it, in Postgres up to 25 MB); files nothing refers to are cleaned up after a day. A PDF opens in the built-in reader
(`screens/PdfReader.tsx`, pdf.js, loaded on demand): drop one on the sidebar, a folder, an empty
pane, or use the import menu. Select text to highlight it in five colours, draw with the pen, pin
notes, erase, zoom, jump to a page, and list marks in the side panel. Marks are page fractions
stored in the reader page's encrypted body, so they sync and export (as markdown) like any page.

Media shows in place: pictures, video and sound play, and PDFs show a page at a time with a Read
button. Each file can be an embed or just a link, the way `![x](y)` differs from `[x](y)`: the
Link/Embed button on a file in a text page (saved as `::file[id]` or `::file[id link]`), and "Show as
a link" or "Show in place" in a canvas card's right-click menu. Files the browser can't show are
always links.

**Links and backlinks.** Type `[[` in a text page to link to another page (or make one); links show
the page's current title (saved as `[[id|Title]]`, exported as `[[Title]]`). Each text page lists
the pages that link to it or embed it under "Linked from". This is worked out in the browser from the
decrypted pages; the server sees none of it.

**Pixel icons.** Controls are icons, not words: 16x16 bitmaps with 1px strokes, drawn in
`src/icons-art.ts` with a few line and box primitives so diagonals step like pixel art, and
rendered crisp in the current text colour. Every one keeps a `title` and `aria-label`. Add
one with `draw((c) => { c.rect(…); c.line(…); })`; a test checks they are all 16x16.

**Status bar.** Like nvim, the bottom line carries everything that is state rather than
content: save state (SAVED / SAVING / OFFLINE / ERROR), folder › page, word count, page
export and delete, storage, theme, account and log out. The top of the page stays empty.

**Themes.** Auto (follows the system), Paper, Sepia, Dark, Nord and Terminal. A theme only
swaps five colour variables in `styles.css` (`html[data-theme=…]`), so add one by adding a
block there and an entry in `src/theme.ts`. The choice is kept in `localStorage`.

**Loading.** Every wait uses one animation, a dither that pulses and drifts in the current
text colour: `<Loading/>` for whole screens, `<Dither/>` for small marks, and `busy` on
`<Button>`. Reach for those rather than writing a new spinner.

**Files in object storage (Cloudflare R2).** Set `R2_ACCOUNT_ID` (or `R2_ENDPOINT` for any
S3-compatible server), `R2_BUCKET`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` and every file and picture,
whatever its size (up to 100 MB), is encrypted in the browser, in 4 MiB pieces, and uploaded straight to the
bucket with a short-lived signed URL; Postgres keeps only a small record with the name and type.
The server hands out URLs and keeps a ledger (`blobs`) so the bytes count against the plan from
the moment room is reserved; it deletes the object when the file is deleted, when an upload is
never finished (hourly check), and when the account is deleted. The bucket needs a CORS rule
allowing GET, PUT and HEAD from the app's origin. With no `R2_*` settings, files stay inside
records (25 MB cap), so nothing breaks.

**Plans and billing.** One prefill plan covers every app, with a free tier; plans differ only in
storage, counted across all apps. Plans, Polar checkout, the webhook, cancelling and the account
page's billing calls all live in prefill-accounts. The Security page here shows the plan and
storage and starts a checkout or a switch through it.

**Account page.** Plan and storage; change password; make a new recovery key; delete the account
(asks for the password and the word `delete`; the account service ends any subscription, then
asks every prefill app to delete what that person stored). The footer storage meter opens it,
and an out-of-storage save error links to it.

**Import and export.** `Import markdown files…` in the command palette makes a page per
`.md`, `.markdown` or `.txt` file (up to 5 MB each), using a leading `# heading` as the title.
It is read in the browser and saved encrypted like any page. Export is per page, or everything.

**Legal.** `/terms` and `/privacy` are public pages describing what the product does today
(`apps/notes-web/src/screens/Legal.tsx`). They are a starting point, not legal advice: have
them reviewed and say who runs the service before taking payments. `VITE_SUPPORT_EMAIL` adds
a contact line.

**Backups.** `deploy/backup.sh` writes a compressed dump of the Notes schema and keeps the
newest 14; `deploy/restore-check.sh` restores one into a throwaway database and counts what
came back, without touching the live data. Run the first daily from cron, copy the folder off
the machine, and run the second now and then.

## Waitlist API (no longer used by the landing page)

`POST /api/waitlist` with `{ "email": "...", "plan": "hosted" | "self-host" | "undecided", "product": "notes" }`

- Always `200 {"ok":true}` for a valid email, new or repeat, so the list can't be probed.
  A repeat signup only changes the stored plan when a plan is given.
- `400` `invalid_email` / `invalid_plan` / `invalid_product`; `429` `rate_limited` (5 per IP per 10 min, in memory).
- Honeypot field `website`: filled in → silently accepted and dropped.
- Stores email, product, plan and timestamp only. No IPs, user agents or tracking ids.

`GET /api/health` checks the database.

Export the list:

```bash
psql "$DATABASE_URL" -c "\copy (select email, plan, created_at from prefill_notes.waitlist order by created_at) to stdout csv header"
```

## Deploy

Production runs on the prefill VPS, next to the code and track stacks, at
<https://prefill.here/notes/> (plus `/drive/`, `/docs/` and `/sheets/` from the same web build):
the four paths share `/notes/assets/`, and the shared Caddy strips each app prefix before
requests reach the containers. The old `notes.prefill.here` address redirects to the new path.
Notes brings no Caddy or Postgres of its own:

- `deploy/compose.prod.yml` runs `notes-web` (the old landing-page image, still built but no
  longer routed), `notes-app` (the combined Notes, Drive, Docs and Sheets app under `/notes/`
  and the sibling paths), `notes-api` and `drive-api` on the infrastructure stack's network,
  `prefill-shared`. The app container is static files behind a small Caddy; it has
  a stricter CSP (`deploy/app.Caddyfile`) that allows WebAssembly for libsodium, Tiptap and
  IronCalc.
- The shared Caddy (`/opt/prefill-suite/infra/Caddyfile`) terminates HTTPS. Import the
  `prefill_notes` snippet from `deploy/shared-caddy.Caddyfile` inside the `prefill.here` site
  block: `/notes/*`, `/drive/*`, `/docs/*` and `/sheets/*` are routed with the prefix stripped
  to `accounts-api` (auth, account, billing), the product API (`notes-api:8080` for Notes,
  `drive-api:8080` for Drive, Docs and Sheets), Bugsink (`/bugs/*`) and `notes-app` (everything
  else, including `/notes/assets/*`). The edge in front of `prefill.here` must send all four
  paths to this VPS.
- Notes and files are stored in schema `prefill_notes`; Drive, Docs and Sheets share the
  `prefill_drive` schema, reached through `drive-api` (the same `notes-api` binary with
  `APP_ID=drive` and `DATABASE_SCHEMA=prefill_drive`).
- Sign-in, plans and billing are the shared account service, `accounts-api`
  ([prefill-accounts](https://github.com/sahil0x01/prefill-accounts)), on the same network.
  The shared Caddy sends each app's `/api/auth/*`, `/api/account`, `/api/account/*`,
  `/api/billing` and `/api/billing/*` to it with the matching `X-Prefill-App` header.

Before the first suite deploy, create the Drive role and schema in the shared Postgres and
add the Drive connection to `/opt/prefill-notes/.env` (mode 600):

```sql
CREATE ROLE prefill_drive LOGIN PASSWORD '<strong password>';
CREATE SCHEMA prefill_drive AUTHORIZATION prefill_drive;
```

```sh
# existing notes settings stay as they are
DATABASE_URL=postgres://prefill_notes:<password>@postgres:5432/prefill
DRIVE_DATABASE_URL=postgres://prefill_drive:<password>@postgres:5432/prefill
INTERNAL_TOKEN=<same value as the account service>
```

Also add the six apps to `APPS` in `/opt/prefill-accounts/.env` (Drive has an internal URL;
Docs and Sheets share Drive and have none, see prefill-accounts). Deploy the storage services
and run migrations before restarting Accounts, because the new cleanup inventory routes replace
the old bulk purge. Then deploy the web build, import the new Caddy snippet and the home Worker.

```bash
cd /opt/prefill-notes && git pull --ff-only
docker compose --env-file .env -f deploy/compose.prod.yml up -d --build
curl -fsS https://prefill.here/notes/api/health
curl -fsS https://prefill.here/drive/api/health
```

For the R2 bucket shared with Notes, the CORS policy must allow `https://prefill.here` to GET,
PUT and HEAD and **expose `ETag`** (multipart uploads for files over 8 MiB read it). Run
`deploy/backup.sh` daily for both `prefill_notes` and `prefill_drive` (with
`DATABASE_SCHEMA=prefill_drive`) into separate destinations, keep an independent copy of the
encrypted bucket, and rehearse a restore with `deploy/restore-check.sh` before launch.

**Error tracking.** Point it at Bugsink (or Sentry) and uncaught errors, panics, failed
requests and anything the API logs at `error` arrive as reports. Set `SENTRY_DSN` for the API,
and `VITE_SENTRY_DSN` plus `TRACKER_ORIGIN` for the app (the DSN is baked into the app image, so
rebuild it; leave `TRACKER_ORIGIN` empty when the DSN is on the app's own host, as in production, where
the shared Caddy forwards `/notes/bugs/*` to Bugsink, so the DSN is `https://<key>@prefill.here/notes/bugs/<id>`;
otherwise it is the tracker's address, added to the page's CSP). Unset, nothing
is sent and nothing extra is loaded. Reports never contain note text, titles, file names, keys,
request bodies, cookies, query strings, IP addresses or emails: only the error, its stack, the
route (ids replaced by `:id`), the app version and an anonymous account id. Every API response
carries `X-Request-Id`; the same id is on that request's log lines (`LOG_FORMAT=json`) and on both
the server's and the browser's report, so one failure can be followed across all three. A crash
screen shows a short report code a user can send you. Source maps are not uploaded, so browser
stack traces are minified.

The shared Caddy needs the updated snippet too: copy
`deploy/shared-caddy.Caddyfile` into `/opt/prefill-suite/infra/Caddyfile`, import `prefill_notes` in the `prefill.here` site block and reload it. The notes browser app is built for the `/notes/` base path; `R2` bucket CORS must allow `https://prefill.here`.

The infrastructure stack's nightly backup dumps the whole shared database, so it covers
the waitlist.

## License

MIT. See [LICENSE](LICENSE).
