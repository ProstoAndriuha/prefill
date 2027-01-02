import { useRef, useState } from "react";
import { fileBytes } from "../journal/files";
import type { Journals } from "../journal/store";
import { dayFromName, doodleSvg, groupImports, importBody, pageMarkdown, printFileName, safeName } from "../journal/transfer";
import { saveAll, savedNote, type Item } from "../download";
import { type Entry, type FileRec, type Page } from "../journal/types";
import { ToolButton } from "../ui";
import { Row } from "./JournalSettingsControls";

/** Everything, saved by this device: Markdown, one file per day, plus the original files. */
export function ExportAll({ store, journal, day: onlyDay }: { store: Journals; journal?: string; day?: string }) {
  const [state, setState] = useState<{ busy: boolean; note?: string }>({ busy: false });

  async function run() {
    setState({ busy: true, note: "Gathering pages…" });
    const entries: Item[] = [];
    const enc = new TextEncoder();
    const used = new Set<string>();
    const text = (name: string, body: string, date: Date) => entries.push({ name, date, load: async () => enc.encode(body) });
    try {
      for (const j of store.journals) {
        if (journal && journal !== j.id) continue;
        let folder = safeName(`${j.data.name}${j.data.volume > 1 ? ` vol ${j.data.volume}` : ""}`);
        while (used.has(folder)) folder += " (2)";
        used.add(folder);
        const byDay = new Map<string, Entry<Page>[]>();
        for (const p of store.pages)
          if (p.data.journal === j.id && (!onlyDay || p.data.day === onlyDay)) byDay.set(p.data.day, [...(byDay.get(p.data.day) ?? []), p]);
        for (const [day, list] of [...byDay].sort(([a], [b]) => a.localeCompare(b))) {
          const pages = list.sort((a, b) => a.data.created - b.data.created).map((p) => p.data);
          const recs = new Map<string, FileRec>();
          for (const p of pages)
            for (const x of p.prints ?? []) {
              const f = store.files.get(x.file);
              if (f) recs.set(x.file, f.data);
            }
          const date = new Date(pages[0].updated);
          text(`${folder}/${day}.md`, pageMarkdown(pages, recs), date);
          let n = 0;
          for (const p of pages)
            for (const x of p.prints ?? []) {
              const rec = recs.get(x.file);
              if (!rec) continue;
              n++;
              entries.push({ name: `${folder}/${printFileName(day, n, rec)}`, size: rec.size, date: new Date(rec.created), load: () => fileBytes(x.file, rec) });
            }
          pages.forEach((p, i) => {
            if (p.doodle?.length) text(`${folder}/files/${day}-doodle${i ? `-${i + 1}` : ""}.svg`, doodleSvg(p.doodle), date);
          });
        }
      }
    } catch {
      return setState({ busy: false, note: "Couldn't prepare the export. Try again." });
    }
    if (!entries.length) return setState({ busy: false, note: "There's nothing to export yet." });
    try {
      const out = await saveAll(entries, `prefill-journal-${new Date().toISOString().slice(0, 10)}`, (done, total) =>
        setState({ busy: true, note: `Saving ${Math.min(done + 1, total)} of ${total}. Keep this tab open.` }),
      );
      setState({ busy: false, note: savedNote(out) });
    } catch {
      setState({ busy: false, note: "Couldn't write the files. Check the space on your disk and try again." });
    }
  }

  return (
    <Row
      label={onlyDay ? "Export entry" : journal ? "Export journal" : "Export everything"}
      hint="Markdown, one file per day, plus the original photos and files, into a folder or as zips. Decrypted on this device."
    >
      <div className="flex flex-col items-start gap-1.5 sm:items-end">
        <ToolButton onClick={run} disabled={state.busy}>
          {state.busy ? "Exporting…" : "Export"}
        </ToolButton>
        {state.note && (
          <span role="status" className="font-mono text-[12px] text-muted">
            {state.note}
          </span>
        )}
      </div>
    </Row>
  );
}

export /** Markdown or plain text files with dates in their names become pages in one journal. */
function ImportFiles({ store }: { store: Journals }) {
  const open = store.journals.filter((j) => !j.data.shelved);
  const [into, setInto] = useState(open[0]?.id ?? "");
  const [note, setNote] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  async function take(files: File[]) {
    if (!into) return;
    const skipped: string[] = [];
    const failed: string[] = [];
    const read: { day: string; body: string }[] = [];
    for (const f of files) {
      const day = dayFromName(f.name);
      if (!day || f.size > 2 * 1024 * 1024) {
        skipped.push(f.name);
        continue;
      }
      try {
        read.push({ day, body: importBody(await f.text(), day) });
      } catch {
        failed.push(f.name);
      }
    }
    const writes = groupImports(
      read,
      (day) => store.pages.find((p) => p.data.journal === into && p.data.day === day)?.data.body.trim() ?? "",
    );
    for (const w of writes) store.writePage(into, w.day, { body: w.body });
    const added = writes.length;
    const names = (list: string[]) => `${list.slice(0, 3).join(", ")}${list.length > 3 ? "…" : ""}`;
    setNote(
      `${added ? `Added ${added} day${added > 1 ? "s" : ""}.` : "Nothing was added."}${skipped.length ? ` Skipped ${skipped.length} without a date in the name: ${names(skipped)}.` : ""}${failed.length ? ` Couldn't read ${failed.length} file${failed.length > 1 ? "s" : ""}: ${names(failed)}. Try again.` : ""}`,
    );
  }

  return (
    <Row label="Import" hint="Markdown or plain text files with dates in their names, like 2026-12-11.md. A day that already has a page gets the text added at the end.">
      <div className="flex flex-col items-start gap-1.5 sm:items-end">
        {open.length ? (
          <div className="flex items-center gap-2">
            <label className="sr-only" htmlFor="import-into">
              Journal to import into
            </label>
            <select id="import-into" value={into} onChange={(e) => setInto(e.target.value)} className="h-8 max-w-[160px] border border-ink bg-paper px-2 text-[13px]">
              {open.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.data.name || "Untitled"}
                  {j.data.volume > 1 ? ` vol ${j.data.volume}` : ""}
                </option>
              ))}
            </select>
            <ToolButton onClick={() => input.current?.click()}>Choose files</ToolButton>
          </div>
        ) : (
          <span className="text-[13px] text-muted">Start a journal first.</span>
        )}
        <input
          ref={input}
          type="file"
          multiple
          hidden
          accept=".md,.markdown,.txt,text/markdown,text/plain"
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = "";
            void take(files);
          }}
        />
        {note && (
          <span role="status" className="max-w-[320px] font-mono text-[12px] text-muted sm:text-right">
            {note}
          </span>
        )}
      </div>
    </Row>
  );
}
