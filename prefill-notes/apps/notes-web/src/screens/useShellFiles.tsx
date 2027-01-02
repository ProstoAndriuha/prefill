import { useState } from "react";

import { safeName, saveAll, savedNote, unique } from "../download";
import { download, fileName } from "../notes/text";
import { MAX_IMPORT_BYTES, isImportable, parseImport } from "../notes/importer";
import { exportOf, isCanvas, isPdfPage } from "../notes/page";
import { fileBytes, isPdf } from "../notes/files";
import { drawingToText, textToDrawing } from "../notes/convert";
import { exportSvg, parse, type Doc } from "../notes/draw";
import { childFolders, childPages } from "../notes/tree";
import type { Entry, Page } from "../notes/types";

import type { ShellProps } from "./useShellWorkspace";
import type { useShellWorkspace } from "./useShellWorkspace";
import type { useShellNavigation } from "./useShellNavigation";

export function useShellFiles(previous: ShellProps
  & ReturnType<typeof useShellWorkspace>
  & ReturnType<typeof useShellNavigation>) {
  const {
    notes,
    setSidebar,
    setLibrary,
    setCapture,
    captureText,
    setCaptureText,
    importInput,
    page,
    open,
  } = previous;
  const exportPage = (p: Entry<Page>) => {
    if (isCanvas(p.data)) {
      void exportDrawing(parse(p.data.body), (svg) => download(`${fileName(p.data.title)}.svg`, svg, "image/svg+xml"));
      return;
    }
    const x = exportOf(p.data);
    download(`${fileName(p.data.title)}.${x.ext}`, x.text, x.mime);
  };

  /** The other kind of page, made from this one. A copy: nothing is removed. */
  function convertPage(p: Entry<Page>) {
    const title = p.data.title || "Untitled";
    if (isCanvas(p.data)) {
      const id = notes.createPage(p.data.notebook, `${title.replace(/ \(drawing\)$/, "")} (text)`, "");
      notes.editPage(id, { body: drawingToText(parse(p.data.body), p.id) });
      open(id);
    } else {
      open(notes.createPage(p.data.notebook, `${title.replace(/ \(text\)$/, "")} (drawing)`, textToDrawing(p.data.body), "canvas"));
    }
  }

  /** Open a stored PDF in the reader, making its page the first time. */
  const openPdf = (file: string) => open(notes.pdfPageFor(file, notes.files.get(file)?.data.name ?? "PDF"));

  /** Everything as one markdown file, in tree order. Built in the browser; nothing is uploaded. */
  function exportAll() {
    const out: string[] = [];
    const walk = (parent: string | null, depth: number) => {
      const h = "#".repeat(Math.min(depth + 1, 6));
      for (const f of childFolders(notes.notebooks, parent)) {
        out.push(`${h} ${f.data.name}\n`);
        walk(f.id, depth + 1);
      }
      for (const p of childPages(notes.pages, notes.notebooks, parent))
        out.push(`${h} ${p.data.title || "Untitled"}\n\n${isCanvas(p.data) ? "(drawing)" : isPdfPage(p.data) ? exportOf(p.data).text : p.data.body}\n`);
    };
    walk(null, 0);
    download("prefill Notes export.md", out.join("\n"));
  }

  const [fileSave, setFileSave] = useState<{ busy: boolean; note: string; retry?: () => void } | null>(null);
  async function exportDrawing(doc: Doc, save: (svg: string) => void) {
    if (fileSave?.busy) return;
    setFileSave({ busy: true, note: "Preparing drawing…" });
    const result = await exportSvg(doc, notes.readPicture);
    if ("missing" in result) {
      setFileSave({
        busy: false,
        note: `Couldn't load ${result.missing} ${result.missing === 1 ? "picture" : "pictures"}. Drawing not exported.`,
        retry: () => void exportDrawing(doc, save),
      });
      return;
    }
    setFileSave(null);
    save(result.svg);
  }

  async function downloadFiles() {
    if (fileSave?.busy) return;
    const taken = new Set<string>();
    const items = [...notes.files].map(([id, { data: rec }]) => ({
      name: unique(safeName(rec.name), taken),
      date: new Date(rec.created),
      size: rec.size,
      load: () => fileBytes(id, rec),
    }));
    if (!items.length) return setFileSave({ busy: false, note: "There are no files to download." });
    setFileSave({ busy: true, note: "Getting ready…" });
    try {
      const out = await saveAll(items, "prefill Notes files", (done, total) =>
        setFileSave({ busy: true, note: `Downloading file ${Math.min(done + 1, total)} of ${total}. Keep this tab open.` }),
      );
      setFileSave(out.cancelled ? null : { busy: false, note: savedNote(out) });
    } catch {
      setFileSave({ busy: false, note: "Couldn't write the files. Check the space on your disk and try again." });
    }
  }

  /** Pick or drop markdown, text or PDF files: each becomes a page (a PDF opens in the reader). Read here in the browser; the bytes are encrypted before they are saved. */
  async function importFiles(files: FileList | File[] | null, folder = "") {
    if (!files?.length) return;
    let last: string | null = null;
    let skipped = 0;
    for (const f of Array.from(files)) {
      if (isPdf(f)) {
        const id = await notes.createPdfPage(f, folder);
        if (id) last = id;
        else skipped++;
        continue;
      }
      if (!isImportable(f.name) || f.size > MAX_IMPORT_BYTES) {
        skipped++;
        continue;
      }
      const { title, body } = parseImport(f.name, await f.text());
      last = notes.createPage(folder, title, body);
    }
    if (last) open(last);
    if (skipped)
      alert(
        `${skipped} file${skipped === 1 ? " was" : "s were"} skipped. Import takes PDFs up to 100 MB (25 MB where files are kept in records), and .md, .markdown and .txt files up to 5 MB.`,
      );
    if (importInput.current) importInput.current.value = "";
  }

  function removeActive() {
    if (page) setLibrary({ kind: "trash", ids: [page.id], name: page.data.title || "Untitled" });
  }

  const focusSidebar = () => {
    setSidebar((s) => ({ ...s, open: true }));
    setTimeout(() => {
      const t = document.querySelector<HTMLElement>('aside [role="treeitem"][aria-current="page"], aside [role="treeitem"]');
      (t ?? document.querySelector<HTMLElement>("aside button"))?.focus();
    }, 0);
  };
  /** Quick capture: a thought saved as a page from anywhere in Notes (Alt Shift C). */
  const openCapture = () => {
    setCaptureText("");
    setCapture(true);
  };
  function saveCapture() {
    const text = captureText.trim();
    if (!text) return;
    const [first, ...rest] = text.split("\n");
    const title = first.replace(/^#+\s*/, "").slice(0, 90);
    const body = rest.join("\n").trim() ? text : text;
    const id = notes.createPage("", title, body);
    setCapture(false);
    setCaptureText("");
    open(id);
  }
  const focusEditor = () => {
    const g = document.querySelector<HTMLElement>(`section[aria-label^="Editor group"] [data-tab][aria-selected="true"]`);
    const body = g?.closest("section")?.querySelector<HTMLElement>('[role="textbox"], [tabindex="0"]:not([role="tab"])');
    (body ?? g)?.focus();
  };

  return {
    exportPage,
    convertPage,
    openPdf,
    exportAll,
    fileSave,
    setFileSave,
    exportDrawing,
    downloadFiles,
    importFiles,
    removeActive,
    focusSidebar,
    openCapture,
    saveCapture,
    focusEditor,
  };
}
