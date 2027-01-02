import { type AppId } from "./suite-ui";

export type CliBeatSpec = {
  app: AppId;
  headline: string;
  command: string;
  caption: string;
  json: string[];
};

export const CLI_BEATS: Record<AppId, CliBeatSpec> = {
  notes: {
    app: "notes",
    headline: "Or run headlessly from the CLI.",
    command: 'prefill notes create "Launch checklist" --notebook Work --body - --json',
    caption: "XChaCha20-Poly1305 · local Vault",
    json: [
      "{",
      '  "ok": true,',
      '  "action": "create",',
      '  "page": {',
      '    "title": "Launch checklist",',
      '    "notebookPath": "Work",',
      '    "words": 38, "version": 1',
      "  }",
      "}",
    ],
  },
  journal: {
    app: "journal",
    headline: "Write today's page from an agent.",
    command: 'prefill journal write today --mood calm --body "Walked home through the park." --json',
    caption: "daily entry · encrypted on device",
    json: [
      "{",
      '  "ok": true,',
      '  "action": "write",',
      '  "entry": {',
      '    "day": "2026-12-27",',
      '    "mood": "calm",',
      '    "body": "Walked home through the park."',
      "  }",
      "}",
    ],
  },
  tasks: {
    app: "tasks",
    headline: "Schedule in one CLI command.",
    command: 'prefill tasks create "Draft launch tweet today 4pm 30m /work" --quick --json',
    caption: "natural-language parser · E2EE",
    json: [
      "{",
      '  "ok": true,',
      '  "action": "create",',
      '  "task": {',
      '    "title": "Draft launch tweet",',
      '    "due": "2026-12-27", "time": "16:00",',
      '    "estimate": 30, "listName": "Work"',
      "  }",
      "}",
    ],
  },
  drive: {
    app: "drive",
    headline: "Upload & share encrypted files.",
    command: "prefill drive upload ./Budget.csv --parent Work --json",
    caption: "4 MiB sealed chunks · zero-knowledge",
    json: [
      "{",
      '  "ok": true,',
      '  "action": "upload",',
      '  "item": {',
      '    "name": "Budget.csv",',
      '    "mime": "text/csv",',
      '    "size": 1024, "ext": true',
      "  }",
      "}",
    ],
  },
  docs: {
    app: "docs",
    headline: "Edit Markdown & export DOCX.",
    command: "prefill docs export 9f4c... ./launch-plan.docx --format docx --json",
    caption: "TipTap JSON ↔ Markdown → .docx",
    json: [
      "{",
      '  "ok": true,',
      '  "action": "export",',
      '  "format": "docx",',
      '  "outPath": "./launch-plan.docx",',
      '  "bytes": 18432',
      "}",
    ],
  },
  sheets: {
    app: "sheets",
    headline: "Evaluate live IronCalc formulas.",
    command: 'prefill sheets set 4b2a... F2 "=SUM(B2:E2)" --json',
    caption: "IronCalc WASM · live evaluation",
    json: [
      "{",
      '  "ok": true,',
      '  "action": "set",',
      '  "sheet": "Sheet1",',
      '  "cell": "F2",',
      '  "input": "=SUM(B2:E2)",',
      '  "value": "$7,500.00"',
      "}",
    ],
  },
  books: {
    app: "books",
    headline: "Read EPUBs & save highlights.",
    command: 'prefill books marks add 7a1e... --page 0 --kind Highlight --quote "Private by default." --json',
    caption: "EPUB/PDF parser · encrypted marks",
    json: [
      "{",
      '  "ok": true,',
      '  "action": "marks:add",',
      '  "mark": {',
      '    "page": 0, "kind": "Highlight",',
      '    "quote": "Private by default."',
      "  }",
      "}",
    ],
  },
};
