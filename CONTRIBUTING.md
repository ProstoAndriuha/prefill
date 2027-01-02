# Contributing to Prefill

A small fix, a regression test or a clearer error message is a useful first contribution. Start with the [good first issues](https://github.com/sahil0x01/prefill/labels/good%20first%20issue) and filter by product using the `area:` labels. Check for linked pull requests before you start. For a larger change, open a feature request to discuss the intended behavior.

## Set up a change

Fork the repository and clone your fork. Follow the [local setup](README.md#run-locally) from the install step, then create a branch such as `git switch -c drive/reverse-sort`. For a focused unit test you can skip the full server.

Use a test account and invented data. Keep recovery keys, session cookies, service credentials, private files and live sharing links out of commits, issues, logs and screenshots. Please report suspected vulnerabilities privately to the maintainer.

## Find the code

The [React entry point](prefill-web/src/main.tsx) chooses a lazy product module using the URL. The release build produces one app in `dist/app`. Product packages still own their tests. Switching products loads the same entry at the new URL and keeps the existing encrypted handoff between pages. The [Rust entry point](prefill-api/src/main.rs) composes the product routers on one listener. Keep existing URLs and storage identities stable when moving code.

| Area | Interface | Service or supporting code |
| --- | --- | --- |
| Notes | [Screens](prefill-notes/apps/notes-web/src/screens/) | [Notes API](prefill-notes/apps/notes-api/src/) |
| Journal | [Screens](prefill-journal/apps/journal-web/src/screens/) | [Journal API](prefill-journal/apps/journal-api/src/) |
| Tasks | [Views and scheduling](prefill-tasks/apps/tasks-web/src/tasks/) | [Tasks API](prefill-tasks/apps/tasks-api/src/) |
| Drive | [File browser](prefill-notes/apps/notes-web/src/suite/Suite.tsx) | [Runtime wiring](prefill-api/src/main.rs) |
| Docs | [Editor](prefill-notes/apps/notes-web/src/suite/Docs.tsx) | [Shared snapshots](prefill-notes/apps/notes-api/src/shares.rs) |
| Sheets | [Editor](prefill-notes/apps/notes-web/src/suite/Sheets.tsx) | [Shared records](prefill-notes/apps/notes-api/src/records.rs) |
| Accounts | [Sign-in example](prefill-notes/apps/notes-web/src/screens/Login.tsx) | [Accounts API](prefill-accounts/apps/accounts-api/src/) |
| Home | [Static site](prefill-home/public/) | [Worker](prefill-home/worker.js) |
| Learn | [Interface scripts](prefill-learn/src/scripts/) | [Build scripts](prefill-learn/scripts/) |

For a Drive storage change, start in the Notes API used by the unified server. Keep document text, filenames, workbook cells and other private content on the client side of the encryption boundary. For Learn, read [its contribution instructions](prefill-learn/AGENTS.md) before editing.

## Check your work

Run the checks that exercise your change from the repository root. Mention any checks you skipped in the pull request.

| Scope | Command |
| --- | --- |
| Notes and editors | `pnpm --filter @prefill/notes-web test` (also covers Drive, Docs and Sheets) |
| Journal or Tasks | `pnpm --filter @prefill/journal-web test` or `pnpm --filter @prefill/tasks-web test` |
| All web tests and theme checks | `pnpm test` |
| Web build | `pnpm build` |
| Product startup and offline reloads | `pnpm test:web` after building, with Playwright and Chromium |
| One Rust package | `cargo test --locked -p tasks-api` (substitute `accounts-api`, `notes-api` or `journal-api`) |
| Unified API build | `pnpm build:api` |
| Workspace Rust tests | `pnpm test:api` |

The web packages list test files explicitly in their package scripts. Register new test files there. For Home or Learn, run `npm ci` in the relevant directory. Use `npm run dev` in Home or `npm run build` in Learn.

### Database tests

Some tests skip themselves when `TEST_DATABASE_URL` is absent. To exercise them with the disposable local database, run the following in a POSIX shell from the repository root.

```sh
pnpm preview:db
(
  . .preview/postgres.env
  export TEST_DATABASE_URL="postgres://postgres:$POSTGRES_PASSWORD@127.0.0.1:55493/prefill_preview"
  pnpm test:api
)
```

### Source file length

Run `node scripts/check-file-length.mjs` to check the 300-line limit for tracked and untracked source files, including tests. The check excludes generated `worker-configuration.d.ts` and non-source documentation, data and static markup.

### Browser checks

The preview serves built files. Rebuild after edits with `pnpm build` or `pnpm build:api`. With the database running and the ordinary preview stopped, run `TEST_BUCKET=1 pnpm preview` in one terminal and `pnpm test:browser` in another. The smoke check needs Playwright and Chromium. Set `PLAYWRIGHT_MODULE` and `CHROMIUM_BIN` to their installed paths if needed. The [mock bucket](prefill-ops/ops/suite/bucket.mjs) loses its contents on restart.

The browser suite also runs `TEST_SHEETS_LOCAL=1 node scripts/check-sheets.cjs` for Sheets tables, formatting, find, context menus, keyboard navigation, and mobile controls. It uses the local preview at port 19405 by default. Set `PREFILL_PREVIEW_PORT` to use a different local port. An existing synthetic account can be supplied through `PREFILL_SHEETS_TEST_EMAIL` and `PREFILL_SHEETS_TEST_PASSWORD`.

For a focused Docs and Sheets persistence check, run `node scripts/check-editors.cjs` against the local preview with the same Playwright and Chromium environment variables. It creates synthetic documents, reloads them, checks the spreadsheet formula result and verifies Drive navigation.

## Open a pull request

1. Keep the diff focused and follow the surrounding code style.
2. Describe what changed for the user. Link the issue with `Closes #123` if the change resolves it.
3. List commands and results. For UI changes, include a screenshot or short recording with sample data and check keyboard access and a narrow viewport.
4. Call out changes to stored data, sync, permissions or exports so reviewers can check compatibility.

## Upgrade checks

When changing routing, encrypted storage or product startup, run the [cross-version browser test](prefill-ops/ops/suite/upgrade.md) with synthetic data. The [deployment guide](deploy/README.md) covers the isolated Docker rehearsal and rollback.
