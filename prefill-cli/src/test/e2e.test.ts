import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { strToU8, zipSync } from "fflate";
import { startMockPrefillServer } from "./mock-server.ts";
import { runCli } from "./cli-runner.ts";

test("end-to-end headless CLI across auth + all 7 products with real E2EE", async () => {
  const srv = await startMockPrefillServer();
  const workDir = await mkdtemp(join(tmpdir(), "prefill-cli-e2e-"));
  const prevSession = process.env.PREFILL_SESSION_FILE;
  process.env.PREFILL_SESSION_FILE = join(workDir, "session.json");

  try {
    // 1. Auth: signup, status, logout, login
    const signup = await runCli([
      "auth",
      "signup",
      "--url",
      srv.baseUrl,
      "--email",
      "agent@prefill.test",
      "--password",
      "correct horse battery staple",
    ]);
    assert.equal(signup.code, 0);
    assert.equal(signup.json.ok, true);
    assert.equal(typeof signup.json.recoveryKey, "string");

    const status = await runCli(["auth", "status"]);
    assert.equal(status.code, 0);
    assert.equal((status.json.user as { email: string }).email, "agent@prefill.test");

    assert.equal((await runCli(["auth", "logout"])).code, 0);
    const login = await runCli([
      "auth",
      "login",
      "--url",
      srv.baseUrl,
      "--email",
      "agent@prefill.test",
      "--password",
      "correct horse battery staple",
    ]);
    assert.equal(login.code, 0);

    // 2. Tasks
    const taskList = await runCli(["tasks", "lists", "create", "Engineering"]);
    assert.equal(taskList.code, 0);
    const createdTask = await runCli([
      "tasks",
      "create",
      "Ship headless CLI tomorrow 9am #agents /Engineering !3",
      "--quick",
    ]);
    assert.equal(createdTask.code, 0);
    const taskObj = createdTask.json.task as { id: string; title: string; priority: number; tags: string[]; listName: string };
    assert.equal(taskObj.priority, 3);
    assert.deepEqual(taskObj.tags, ["agents"]);
    assert.equal(taskObj.listName, "Engineering");

    const subAdd = await runCli(["tasks", "subtask", "add", taskObj.id, "Write E2E tests"]);
    assert.equal(subAdd.code, 0);
    const completed = await runCli(["tasks", "complete", taskObj.id]);
    assert.equal(completed.code, 0);
    assert.notEqual((completed.json.task as { done: number | null }).done, null);

    // 3. Notes
    const nb = await runCli(["notes", "notebooks", "create", "Architecture"]);
    assert.equal(nb.code, 0);
    const note = await runCli([
      "notes",
      "create",
      "Headless Design",
      "--notebook",
      "Architecture",
      "--body",
      "# Overview\nZero-knowledge CLI.",
    ]);
    assert.equal(note.code, 0);
    const noteId = (note.json.page as { id: string }).id;
    const noteUpdated = await runCli(["notes", "update", noteId, "--append", "- Works across 7 products"]);
    assert.equal(noteUpdated.code, 0);
    const noteSearch = await runCli(["notes", "search", "Zero-knowledge"]);
    assert.equal(noteSearch.code, 0);
    assert.equal(noteSearch.json.count, 1);

    // 4. Journal
    const jWrite = await runCli([
      "journal",
      "write",
      "today",
      "--body",
      "Built the headless CLI today.",
      "--mood",
      "bright",
    ]);
    assert.equal(jWrite.code, 0);
    const jGet = await runCli(["journal", "get", "today"]);
    assert.equal(jGet.code, 0);
    assert.equal((jGet.json.entry as { mood: string }).mood, "bright");
    assert.match((jGet.json.entry as { body: string }).body, /Built the headless CLI/);

    // 5. Drive (folder, encrypted blob upload/download, move, share)
    const folder = await runCli(["drive", "mkdir", "Reports"]);
    assert.equal(folder.code, 0);
    const folderId = (folder.json.folder as { id: string }).id;

    const samplePath = join(workDir, "sample.txt");
    await writeFile(samplePath, "Secret encrypted drive payload!", "utf8");
    const uploaded = await runCli(["drive", "upload", samplePath, "--parent", folderId]);
    assert.equal(uploaded.code, 0);
    const fileId = (uploaded.json.item as { id: string }).id;

    const downloadedPath = join(workDir, "downloaded.txt");
    const dl = await runCli(["drive", "download", fileId, downloadedPath]);
    assert.equal(dl.code, 0);
    assert.equal(await readFile(downloadedPath, "utf8"), "Secret encrypted drive payload!");

    const share = await runCli(["drive", "share", "create", fileId, "--public"]);
    assert.equal(share.code, 0);
    assert.match(String(share.json.url), /#k=/);

    // 6. Docs (Markdown <-> TipTap JSON + DOCX export)
    const docCreated = await runCli([
      "docs",
      "create",
      "Q4 Spec",
      "--body",
      "# Q4 Spec\n\nAll **7 products** work headlessly.",
      "--style",
      "editorial",
      "--goal",
      "500",
    ]);
    assert.equal(docCreated.code, 0);
    const docId = (docCreated.json.doc as { id: string }).id;

    const docGet = await runCli(["docs", "get", docId, "--format", "markdown"]);
    assert.equal(docGet.code, 0);
    assert.match(String((docGet.json.doc as { content: string }).content), /\*\*7 products\*\*/);

    const docxPath = join(workDir, "q4-spec.docx");
    const docExp = await runCli(["docs", "export", docId, docxPath, "--format", "docx"]);
    assert.equal(docExp.code, 0);
    const docxBytes = await readFile(docxPath);
    assert.equal(docxBytes[0], 0x50); // ZIP 'P'
    assert.equal(docxBytes[1], 0x4b); // ZIP 'K'

    // 7. Sheets (IronCalc WASM formulas + range + CSV/XLSX export)
    const sheetCreated = await runCli(["sheets", "create", "Budget 2026"]);
    assert.equal(sheetCreated.code, 0);
    const sheetId = (sheetCreated.json.sheet as { id: string }).id;

    const setRange = await runCli([
      "sheets",
      "set-range",
      sheetId,
      "A1",
      "--values",
      JSON.stringify([
        ["Item", "Cost"],
        ["Server", 40],
        ["Storage", 15],
        ["Total", "=SUM(B2:B3)"],
      ]),
    ]);
    assert.equal(setRange.code, 0);

    const sheetRead = await runCli(["sheets", "read", sheetId]);
    assert.equal(sheetRead.code, 0);
    assert.equal((sheetRead.json.cells as Record<string, string>)["B4"], "55");

    const xlsxPath = join(workDir, "budget.xlsx");
    const sheetExp = await runCli(["sheets", "export", sheetId, xlsxPath, "--format", "xlsx"]);
    assert.equal(sheetExp.code, 0);
    assert.equal((await readFile(xlsxPath))[0], 0x50);

    // 8. Books (EPUB upload, TOC/chapter reading, progress, highlights/marks, notebook export)
    const epubPath = join(workDir, "agents.epub");
    const epubBytes = zipSync({
      "META-INF/container.xml": strToU8(
        `<container><rootfiles><rootfile full-path="content.opf"/></rootfiles></container>`,
      ),
      "content.opf": strToU8(
        `<package><metadata><dc:title>Agent Handbook</dc:title><dc:creator>Sahil</dc:creator></metadata>` +
          `<manifest><item id="c1" href="c1.xhtml"/></manifest><spine><itemref idref="c1"/></spine></package>`,
      ),
      "c1.xhtml": strToU8(`<html><body><h1>Intro</h1><p>Agents love clean CLIs.</p></body></html>`),
    });
    await writeFile(epubPath, epubBytes);

    const bookAdded = await runCli(["books", "add", epubPath, "--title", "Agent Handbook", "--author", "Sahil"]);
    assert.equal(bookAdded.code, 0);
    const bookId = (bookAdded.json.book as { id: string }).id;

    const bookRead = await runCli(["books", "read", bookId, "--page", "0"]);
    assert.equal(bookRead.code, 0);
    assert.match((bookRead.json.chapter as { text: string }).text, /Agents love clean CLIs/);

    const markAdded = await runCli([
      "books",
      "marks",
      "add",
      bookId,
      "--page",
      "0",
      "--kind",
      "Highlight",
      "--quote",
      "Agents love clean CLIs.",
      "--note",
      "Core design principle",
    ]);
    assert.equal(markAdded.code, 0);

    const exportedNotes = await runCli(["books", "export-notes", bookId, "--format", "md"]);
    assert.equal(exportedNotes.code, 0);
    assert.match(String(exportedNotes.json.content), /Agents love clean CLIs/);
    assert.match(String(exportedNotes.json.content), /Core design principle/);
  } finally {
    if (prevSession === undefined) delete process.env.PREFILL_SESSION_FILE;
    else process.env.PREFILL_SESSION_FILE = prevSession;
    await srv.close();
    await rm(workDir, { recursive: true, force: true });
  }
});
