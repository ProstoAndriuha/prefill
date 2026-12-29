# prefill.here

The home page for prefill, at **https://prefill.here**. Eight apps share one Prefill account:

- [Notes](https://prefill.here/notes/): pages, drawings and PDFs, end-to-end encrypted ([source](https://github.com/sahil0x01/prefill-notes)).
- [Journal](https://prefill.here/journal/): journals that feel like paper ([source](https://github.com/sahil0x01/prefill-journal)).
- [Tasks](https://prefill.here/tasks/): lists, boards and a calendar ([source](https://github.com/sahil0x01/prefill-tasks)).
- [Drive](https://prefill.here/drive/): encrypted files, folders and attachments across every app ([source](https://github.com/sahil0x01/prefill-drive)).
- [Docs](https://prefill.here/docs/): encrypted documents with inline attachments, DOCX/Markdown/PDF export and read-only sharing ([source](https://github.com/sahil0x01/prefill-docs)).
- [Sheets](https://prefill.here/sheets/): encrypted spreadsheets with formulas and CSV/XLSX import and export ([source](https://github.com/sahil0x01/prefill-sheets)).
- [Books](https://prefill.here/books/) for reading and annotating EPUBs and PDFs.
- [Code](https://prefill.here/code/) for working with a coding agent and reviewing changes.

## Product demos

The [gallery](https://prefill.here/#demos) includes all eight apps and Ruy, the terminal coding agent. Each demo has an MP4, a JPEG poster and searchable chapters in [public/media/demos](public/media/demos/).

The [Prefill Code walkthrough](https://prefill.here/media/demos/code.mp4) runs 1:23. In this live session, Ruy fixes duplicate GitHub repository entries, adds tests in response to an inline comment, and reruns the tests. The walkthrough ends with a saved PR draft before publication. Only the waits for the agent are sped up.

## Hosting

Plain HTML, CSS and one small script in `public/`, no build step. The hero tour is separate from the individual demos. The `prefill-home` Cloudflare Worker serves the static assets. The same Worker routes `prefill.here/notes`, `/journal`, `/tasks`, `/drive`, `/docs`, `/sheets`, `/books` and `/code` to the prefill VPS (`worker.js`), while `prefill.here/learn` belongs to the `prefill-learn` Worker; the old `learn.prefill.here` hostname redirects to `/learn/`. It uses the same paper-and-ink palette and pixel app rail as the prefill apps, set in Geist and Geist Mono with pixel corners and hard shadows. The rail glyphs are a custom 24px, 1px-stroke pixel set shared with the apps (`AppRail.tsx` in prefill-notes, prefill-journal and prefill-tasks); `dev/demo-video/src/rail-icons.json` mirrors them for the OG card.

```bash
npm install      # once
npm run dev      # http://localhost:8787
npm run deploy   # upload to Cloudflare (run `npx wrangler login` once first)
```

Fonts (Geist and Geist Mono) are self-hosted from `public/fonts/` under the SIL Open Font License.

Code is [MIT](LICENSE).
