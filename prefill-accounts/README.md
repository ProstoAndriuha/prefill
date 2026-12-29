# prefill accounts

One prefill account for every prefill app (Notes, Journal, Tasks, Drive, Docs, Sheets and whatever comes next): sign-up, sign-in, sessions and devices, recovery, email changes, the plan and billing, and the storage limit across every app. In production the apps live under one origin at paths (`prefill.here/notes`, `/journal`, `/tasks`, `/drive`, `/docs`, `/sheets`): each app calls `/api/*` under its own base path, the reverse proxy strips the prefix, and the app sends `X-Prefill-App` so emails and billing redirects return to the right path.

It is zero-knowledge. The browser turns the password into two keys with Argon2id; this service only sees the *auth key* (and hashes it again) and keys wrapped in ways it can't open. The same account key unlocks every app's data, so one account works everywhere.

```
apps/accounts-api        the service (Rust, Axum, sqlx, Postgres)
crates/prefill-account   the Rust library every product uses to talk to it
```

## How the apps fit together

- **Sign-in is shared.** The service sets one `prefill_session` cookie (`Path=/`). In production the apps live on one origin at paths — `prefill.here/notes`, `/journal`, `/tasks` — so a host-only cookie (empty `COOKIE_DOMAIN`) covers all of them; a `COOKIE_DOMAIN` is only needed if the apps are also served on subdomains. Each app's proxy strips its path prefix and sends `X-Prefill-App: <id>` when forwarding `/api/auth/*`, `/api/account*` and `/api/billing*` to this service, so the browser stays same-origin and emails/billing redirects return to the right path.
- **One plan for every app.** A subscription unlocks every app at once. Plans differ only in storage, and the limit covers what someone stores in every app together.
- **Each app keeps its own data**, in its own Postgres schema, keyed by the person's id (no foreign key to this service). It asks this service who is signed in, and reserves storage here before it stores anything.
- **Deleting an account deletes everything.** Before the account goes, the subscription is ended and every app is asked to delete that person's data (`POST {app}/internal/purge`). If any app can't, nothing is deleted and the person can try again.

## Using it from a product (Rust)

Add the library:

```toml
prefill-account = { git = "https://github.com/sahil0x01/prefill-accounts" }
```

Set `ACCOUNTS_URL` (e.g. `http://accounts-api:8090`), `INTERNAL_TOKEN` (the same secret as this service) and `APP_ID` (e.g. `tasks`), then:

```rust
use prefill_account::{Accounts, Signed};

let accounts = Arc::new(Accounts::from_env()?);
// put it in your AppState and implement FromRef<AppState> for Arc<Accounts>

async fn save(Signed(me): Signed, State(s): State<AppState>, …) -> Result<…, …> {
    me.require_verified()?;                       // 403 email_unverified
    let grown = new_size - old_size;              // bytes of ciphertext
    let op = Uuid::new_v4();                      // one id per change; retries count once
    if grown > 0 {
        s.accounts.reserve(me.id, grown, op).await?;  // 413 storage_full across every app
    }
    if let Err(e) = write(…).await {
        if grown > 0 { let _ = s.accounts.release(me.id, grown).await; }
        return Err(e);
    }
    if grown < 0 {
        s.accounts.release(me.id, -grown).await?;  // after deleting or shrinking
    }
    …
}
```

What a product must do:

1. **Check the session on every request** with the `Signed` extractor (or `Accounts::session`). It reads the cookie and asks this service, remembering the answer for 15 seconds.
2. **Refuse writes from unverified accounts** (`require_verified`). The service refuses their reservations too.
3. **Reserve before storing, release after deleting.** Only sizes go to the service, never content. Reservations are applied one at a time per person, so writes from several apps or devices at once can't pass the limit. Shrinking is never refused, so someone over their limit after a downgrade can always delete.
4. **Recount hourly.** Sum what you really store per person (records and committed files) and send it with `Accounts::recount`. This fixes drift, such as bytes reserved by a request that crashed before writing. Counts changed in the last 10 minutes are left alone, so a write in flight is never undone.
5. **Serve `POST /internal/purge`.** Guard it with `Accounts::is_internal`, read `prefill_account::Purge { user_id }`, delete everything you hold for that person (rows and objects), and answer 2xx. It must be safe to call twice.
6. **Never expose `/internal/*` publicly.** Only proxy `/api/…`.

## HTTP API

### For the browser (through each app's own origin)

| Method | Path | What it does |
|---|---|---|
| POST | `/api/auth/prelogin` | KDF settings for an email (fake but stable ones for unknown emails) |
| POST | `/api/auth/signup` | New account. The verification link points back to the app it came from (`Origin`) |
| POST | `/api/auth/login`, `/api/auth/logout` | Sign in or out; sets or clears the shared cookie |
| POST | `/api/auth/verify-email`, `/api/auth/resend-verification` | Email verification |
| POST | `/api/auth/recover/start`, `/api/auth/recover/finish` | Recovery with the recovery key |
| POST | `/api/auth/confirm-email-change` | Finish an email change |
| GET | `/api/account/me` | The person, their key bundle, and `plan: {id, name, storage_limit_bytes, storage_used_bytes}` |
| POST | `/api/account/password`, `recovery-key`, `email`, `delete` | Account settings |
| GET, DELETE, POST | `/api/account/sessions`, `/api/account/sessions/{id}`, `/api/account/sessions/revoke-others` | Signed-in devices |
| GET | `/api/billing` | Plans, the current subscription, and storage used across every app |
| POST | `/api/billing/checkout` `{interval: "month" or "year"}` | Polar checkout URL |
| POST | `/api/billing/portal` | Polar customer portal URL (card, invoices) |
| POST | `/api/billing/change` `{interval}` | Switch monthly and yearly |
| POST | `/api/billing/cancel`, `/api/billing/resume` | Cancel at the end of the period (always allowed), or take that back |
| POST | `/api/billing/webhook` | Polar's webhook |

Errors are `{"ok": false, "error": "<code>"}` with the HTTP status.

### For product services (internal network only, `Authorization: Bearer INTERNAL_TOKEN`)

| Method | Path | Body | Answer |
|---|---|---|---|
| GET | `/internal/session` | header `x-prefill-session: <cookie value>` | `{id, email, email_verified, plan: {id, name, paid, storage_limit_bytes, storage_used_bytes}}`, or 401 |
| POST | `/internal/usage` | `{user_id, app, delta, op_id}` | `{used, limit, app_used}`; 413 `storage_full`, 403 `email_unverified`, 404 `no_user` |
| PUT | `/internal/usage` | `{app, totals: [{user_id, bytes}]}` | `{fixed, busy}` |

Each product serves `POST /internal/purge` with `{user_id}`.

## Billing

Polar is the merchant of record: its checkout takes the payment and its portal handles the card, so no card detail reaches prefill. Personal ($5 monthly or $50 yearly) includes 100 GB and 100 weighted hours per month. Pro ($15 monthly or $150 yearly) includes 500 GB and 500 hours. Free includes 100 MB and 5 hours. Existing `prefill` subscriptions map to Personal.

For a Prefill Labs production release, merge the public IDs from `deploy/polar-products.env` into the external accounts configuration, preserving legacy IDs, credentials and webhook settings. Use a separate catalog for sandbox tests. The private compute product uses the meter `4e6a3602-0271-4a71-b864-eaed527edd8a`, which sums `seconds` on `prefill_compute_overage` events. The price is $0.04 per 3,600 weighted seconds. Enable it only with Polar event ingestion access and verified subscription webhooks. Omit `POLAR_COMPUTE_OVERAGE_PRODUCT` to disable overages. Customers must authorize a separate checkout and cap before incurring usage charges.

For migrated subscriptions, preserve both Polar IDs on the verified account. An exact customer and subscription ID match takes precedence over an old checkout UUID. Only this match allows the retired Notes Plus yearly product to renew. New checkouts still use the configured plan and interval. The portal uses the stored Polar customer ID. Never link subscriptions by email alone.

Every webhook is checked before anything changes:

- **Signature** (Standard Webhooks, HMAC-SHA256), with a 5-minute window against replays.
- **Once only:** each delivery id is stored in the same transaction as its effect. A repeat does nothing; a delivery that fails part way is rolled back and Polar's retry applies it.
- **In order:** the person's row is locked, and an event older than the last one applied is ignored, so a late event can't undo a newer one.
- **Only the current subscription can end the plan:** the end of some other subscription never takes the paid plan away.

Paid while `active`, `trialing` or `past_due` (Polar retries the card meanwhile); free once `canceled`, `unpaid`, `incomplete_expired` or revoked. A cancel at the end of the period stays paid until then. A product id that isn't ours changes nothing and is logged as an error. Refunds are logged; access follows the subscription status that Polar reports.

When a former subscriber exceeds 100 MB on Free, growth pauses. Reads, exports, shrinkage and deletion remain available. The hourly job sends three reminders on days 0, 30 and 53. Missed reminders are sent separately. Cleanup starts no sooner than day 60 and at least seven days after the final reminder. Renewing or returning to quota cancels it. Billing and email verification must be enabled for the job.

Drive shows the account-wide preview from GET `/api/account/cleanup`. POST to the same route with `{"keep":["drive/<uuid>"]}` to select up to the allowance. Each storage service exposes authenticated internal `/internal/cleanup-list` and `/internal/cleanup-item` routes. Accounts compares inventory with the usage ledger, then removes whole items in order of trash, oldest files, oldest records. It stops at or below the limit. If the deletion set expands, the final notice repeats. Migration 0006 restarts the notice period for people who previously received a different policy.

## Active users

The service counts them itself, so no tracker runs inside any app. For each account it keeps which days it was used, and in which app (opening it or saving something), for 400 days; the rows go with the account. No times, pages or addresses. To see sign-ups and daily, weekly and monthly active users:

```bash
docker compose --env-file .env -f deploy/compose.prod.yml exec accounts-api accounts-api stats
```

## Running it

```sh
cp .env.example .env      # fill in DATABASE_URL, AUTH_SECRET, INTERNAL_TOKEN, APPS
cargo run -p accounts-api
```

Migrations run on start. Tests, including the database ones (limits under concurrent writes, retries, webhook duplicates and ordering, downgrades over the limit, recounts, and the library against the real service):

```sh
TEST_DATABASE_URL=postgres://postgres@localhost:5432/postgres cargo test --workspace
```

The database tests need a role that can create schemas; each test makes its own. Without `TEST_DATABASE_URL` they are skipped.

## Deploying

`apps/accounts-api/Dockerfile` builds the service (run `docker build -f apps/accounts-api/Dockerfile .` from the repository root). It listens on port 8090. Run it next to the products on the shared network, with the alias `accounts-api` (every product's `ACCOUNTS_URL` is `http://accounts-api:8090`), its own Postgres login and schema, and `APPS` naming every product, e.g.

```
APPS=notes=https://prefill.here/notes|http://notes-api:8080,journal=https://prefill.here/journal|http://journal-api:8080,tasks=https://prefill.here/tasks|http://tasks-api:8080,drive=https://prefill.here/drive|http://drive-api:8080,docs=https://prefill.here/docs,sheets=https://prefill.here/sheets
```

On the prefill VPS it runs from `deploy/compose.prod.yml`, with its settings in `.env` at the repository root:

```bash
docker compose --env-file .env -f deploy/compose.prod.yml up -d --build
```

Each product's Caddy sends `/api/auth/*`, `/api/account`, `/api/account/*`, `/api/billing` and `/api/billing/*` (under its path prefix in production, e.g. `/notes/api/auth/*`) to it with `X-Prefill-App`; nothing else of it is public. Polar's webhook can point at any product path, e.g. `https://prefill.here/notes/api/billing/webhook`.
