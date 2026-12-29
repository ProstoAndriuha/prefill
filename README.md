# Prefill

Prefill brings notes, a journal, tasks, files, books, documents and spreadsheets together under one account. These seven apps encrypt your work on your device and share a storage pool. The same account opens [Prefill Code](https://prefill.here/code/) for coding tasks and patch review.

[Open Prefill](https://prefill.here/) · [Run locally](#run-locally) · [Contribute](CONTRIBUTING.md) · [Good first issues](https://github.com/sahil0x01/prefill/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22good%20first%20issue%22)

[![Watch the two-minute Prefill tour](prefill-home/public/media/unified-hero-poster.jpg)](.github/media/prefill-16x9.mp4?raw=true)

## Individual demos

Explore the browser and CLI workflows, review a patch in [Prefill Code](https://prefill.here/code/), or follow a debugging session with [Ruy](prefill-ruy/), the terminal coding agent. [Browse the gallery](https://prefill.here/#demos) to search chapters within a demo.

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="https://prefill.here/media/demos/notes.mp4"><img src="prefill-home/public/media/demos/notes.jpg" alt="Watch the Notes demo" width="100%"></a><br>
      <strong><a href="https://prefill.here/media/demos/notes.mp4">▶ Notes · 3:44</a></strong><br>
      Link pages, sketch on a canvas, and annotate PDFs.
    </td>
    <td width="50%" valign="top">
      <a href="https://prefill.here/media/demos/journal.mp4"><img src="prefill-home/public/media/demos/journal.jpg" alt="Watch the Journal demo" width="100%"></a><br>
      <strong><a href="https://prefill.here/media/demos/journal.mp4">▶ Journal · 5:27</a></strong><br>
      Add photos, record a voice note, and revisit past entries.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="https://prefill.here/media/demos/tasks.mp4"><img src="prefill-home/public/media/demos/tasks.jpg" alt="Watch the Tasks demo" width="100%"></a><br>
      <strong><a href="https://prefill.here/media/demos/tasks.mp4">▶ Tasks · 4:58</a></strong><br>
      Plan a day, move cards across a board, and set reminders.
    </td>
    <td width="50%" valign="top">
      <a href="https://prefill.here/media/demos/drive.mp4"><img src="prefill-home/public/media/demos/drive.jpg" alt="Watch the Drive demo" width="100%"></a><br>
      <strong><a href="https://prefill.here/media/demos/drive.mp4">▶ Drive · 3:50</a></strong><br>
      Organize files, preview a CSV, and revoke a shared link.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="https://prefill.here/media/demos/docs.mp4"><img src="prefill-home/public/media/demos/docs.jpg" alt="Watch the Docs demo" width="100%"></a><br>
      <strong><a href="https://prefill.here/media/demos/docs.mp4">▶ Docs · 3:46</a></strong><br>
      Write a brief, embed a live table from Sheets, and export to Word.
    </td>
    <td width="50%" valign="top">
      <a href="https://prefill.here/media/demos/sheets.mp4"><img src="prefill-home/public/media/demos/sheets.jpg" alt="Watch the Sheets demo" width="100%"></a><br>
      <strong><a href="https://prefill.here/media/demos/sheets.mp4">▶ Sheets · 4:04</a></strong><br>
      Build a budget, chart a range, and edit records with a form.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="https://prefill.here/media/demos/books.mp4"><img src="prefill-home/public/media/demos/books.jpg" alt="Watch the Books demo" width="100%"></a><br>
      <strong><a href="https://prefill.here/media/demos/books.mp4">▶ Books · 4:05</a></strong><br>
      Read EPUBs and PDFs, mark passages, and export your notebook.
    </td>
    <td width="50%" valign="top">
      <a href="https://prefill.here/media/demos/ruy.mp4"><img src="prefill-home/public/media/demos/ruy.jpg" alt="Watch the Ruy demo" width="100%"></a><br>
      <strong><a href="https://prefill.here/media/demos/ruy.mp4">▶ Ruy · 4:50</a></strong><br>
      Fix a Unicode bug in the terminal, review edits, and rewind a change.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="https://prefill.here/media/demos/code.mp4"><img src="prefill-home/public/media/demos/code.jpg" alt="Watch the Prefill Code demo" width="100%"></a><br>
      <strong><a href="https://prefill.here/media/demos/code.mp4">▶ Prefill Code · 1:03</a></strong><br>
      Add city search, leave a review comment, and check the revised code and tests.
    </td>
  </tr>
</table>

## Explore the apps

| App | Highlights from the [two-minute tour](https://prefill.here/#tour) (Browser + Headless CLI) |
| --- | --- |
| [Notes](https://prefill.here/notes/) | **0:04** Check off a launch list, connect ideas on a canvas, and create notes via `prefill notes`. |
| [Journal](https://prefill.here/journal/) | **0:20** Sketch on a page, move a photo, revisit the month, and write entries via `prefill journal`. |
| [Tasks](https://prefill.here/tasks/) | **0:39** Schedule a task in a sentence, move a Kanban card, and quick-add via `prefill tasks`. |
| [Drive](https://prefill.here/drive/) | **0:58** Preview a CSV, choose who can open a shared file, and upload blobs via `prefill drive`. |
| [Docs](https://prefill.here/docs/) | **1:11** Write a brief with a live table from Sheets and export `.docx` via `prefill docs`. |
| [Sheets](https://prefill.here/sheets/) | **1:24** Edit a budget, turn a chart into a heatmap, and evaluate formulas via `prefill sheets`. |
| [Books](https://prefill.here/books/) | **1:40** Read PDFs and EPUBs with encrypted highlights and annotations in the browser or via `prefill books`. |

[Books reader implementation](prefill-notes/apps/notes-web/src/suite/books/) · [Browser checks](scripts/check-books.cjs)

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

## Headless CLI & AI Agents

All 7 apps (Tasks, Notes, Journal, Drive, Docs, Sheets and Books) work headlessly through [`@prefill/cli`](prefill-cli/README.md). Encryption and decryption stay on your device with the same zero-knowledge vault as the web apps.

```sh
pnpm cli schema --json
pnpm cli auth login --url https://prefill.here --email you@example.com --password-stdin
pnpm cli tasks create "Ship release tomorrow 9am #launch !3" --quick --json
```

- **Agent Skill**: installable from [`skills/prefill/SKILL.md`](skills/prefill/SKILL.md) (`npx skills add sahil0x01/prefill`)
- **Agent & LLM discovery**: [`AGENTS.md`](AGENTS.md) · [`llms.txt`](prefill-home/public/llms.txt) · [`llms-full.txt`](prefill-home/public/llms-full.txt)

## Contribute

Pick a [frontend issue](https://github.com/sahil0x01/prefill/issues?q=is%3Aopen%20is%3Aissue%20label%3Afrontend) or a [backend issue](https://github.com/sahil0x01/prefill/issues?q=is%3Aopen%20is%3Aissue%20label%3Abackend). Each starter issue points to a source file and describes how to check your change. The [contributor guide](CONTRIBUTING.md) covers setup, focused tests and pull requests.

## License

The code is licensed under [MIT](LICENSE). Written material in `prefill-learn/src/content/` is licensed under [CC BY 4.0](prefill-learn/LICENSE-CONTENT).
