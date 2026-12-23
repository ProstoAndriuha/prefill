# Prefill

Prefill brings notes, a journal, tasks, files, books, documents and spreadsheets together under one account. The seven apps encrypt your work on your device and share a storage pool.

[Open Prefill](https://prefill.here/) · [Run locally](#run-locally) · [Contribute](CONTRIBUTING.md) · [Good first issues](https://github.com/sahil0x01/prefill/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22good%20first%20issue%22)

[![Watch the one-minute Prefill tour](prefill-home/public/media/unified-hero-poster.jpg)](.github/media/prefill-16x9.mp4?raw=true)

https://github.com/user-attachments/assets/c80888f9-e23d-40de-a673-c6b1af5023f8

## Explore the apps

| App | Highlights from the [one-minute tour](https://prefill.here/#tour) |
| --- | --- |
| [Notes](https://prefill.here/notes/) | **0:03** Check off a launch list and connect ideas on a drawing canvas. |
| [Journal](https://prefill.here/journal/) | **0:12** Sketch on a page, move a photo and revisit the month. |
| [Tasks](https://prefill.here/tasks/) | **0:24** Schedule a task in a sentence, move a Kanban card and check the calendar. |
| [Drive](https://prefill.here/drive/) | **0:36** Preview a CSV and choose who can open a shared file. |
| [Docs](https://prefill.here/docs/) | **0:42** Write a brief with a live table from Sheets. |
| [Sheets](https://prefill.here/sheets/) | **0:48** Edit a budget, select a range and turn a chart into a heatmap. |

[Books](https://prefill.here/books/) opens PDFs and EPUBs from Drive and keeps private annotations in separate encrypted records. [Reader implementation](prefill-notes/apps/notes-web/src/suite/books/) · [Browser checks](scripts/check-books.cjs)

## Run locally

Install stable Rust, Node.js 24 or later, pnpm 12.21.0 and Docker with a running daemon.

```sh
git clone https://github.com/sahil0x01/prefill.git
cd prefill
pnpm install --frozen-lockfile
pnpm dev
```

Open [local signup](http://127.0.0.1:19405/drive/signup) and create a test account. The first run builds the Rust API and React app and starts PostgreSQL 17 in Docker. The preview uses a separate local database and generates its own service configuration.

Press Ctrl-C to stop the server. Run `docker stop prefill-monorepo-preview-19405` to stop the database. The next run reuses its data.

## How the pieces fit

- [One React app](prefill-web/src/main.tsx) loads the module for the current product URL. [Notes](prefill-notes/apps/notes-web/src/), [Journal](prefill-journal/apps/journal-web/src/) and [Tasks](prefill-tasks/apps/tasks-web/src/) keep their own editors, offline storage and tests. [Drive, Books, Docs and Sheets](prefill-notes/apps/notes-web/src/suite/) share file and editor components.
- [One Rust API](prefill-api/src/main.rs) serves Accounts, Notes, Drive, Journal and Tasks on one listener. [Accounts](prefill-accounts/) manages sign-in, sessions and storage limits. Drive reuses the Notes storage code with its own schema. Books, Docs and Sheets keep their encrypted records in Drive.
- The [landing page](prefill-home/) and [Learn](prefill-learn/) have their own npm projects. See [deployment notes](deploy/README.md) for the production setup.

## Contribute

Pick a [frontend issue](https://github.com/sahil0x01/prefill/issues?q=is%3Aopen%20is%3Aissue%20label%3Afrontend) or a [backend issue](https://github.com/sahil0x01/prefill/issues?q=is%3Aopen%20is%3Aissue%20label%3Abackend). Each starter issue points to a source file and describes how to check your change. The [contributor guide](CONTRIBUTING.md) covers setup, focused tests and pull requests.

## License

The code is licensed under [MIT](LICENSE). Written material in `prefill-learn/src/content/` is licensed under [CC BY 4.0](prefill-learn/LICENSE-CONTENT).
