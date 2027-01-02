import { useRef, useState } from "react";
import { safeName, saveAll, savedNote, unique } from "../download";
import { dayKey } from "./dates";
import type { Tasks } from "./store";
import { normalize, type Entry, type List, type Task } from "./types";
import { Section, Row } from "./TaskSettingsControls";
import { ExportFile } from "./taskSettingsValues";

export function ImportExport({ store, lists }: { store: Tasks; lists: Entry<List>[] }) {
  const [note, setNote] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const download = () => {
    const data: ExportFile = {
      app: "prefill-tasks",
      version: 1,
      exported: new Date().toISOString(),
      lists: lists.map((l) => ({ ...l.data, id: l.id })),
      tasks: store.tasks.map((t) => t.data),
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `prefill-tasks-${dayKey()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNote(`Exported ${store.tasks.length === 1 ? "1 task" : `${store.tasks.length} tasks`}.`);
  };

  const [files, setFiles] = useState<{ busy: boolean; note?: string }>({ busy: false });
  const attached = store.tasks.flatMap((t) => t.data.files.map((f) => ({ ...f, task: t.data.title })));
  const downloadFiles = async () => {
    const from = store.files;
    if (!from) return;
    const taken = new Set<string>();
    const items = attached.map((f) => ({
      name: unique(`${safeName(f.task, "Task")}/${safeName(f.name)}`, taken),
      date: new Date(f.added),
      size: f.size,
      load: () => from.bytes(f.id),
    }));
    setFiles({ busy: true, note: "Getting ready…" });
    try {
      const out = await saveAll(items, "prefill Tasks files", (done, total) => setFiles({ busy: true, note: `Downloading file ${Math.min(done + 1, total)} of ${total}. Keep this tab open.` }));
      setFiles({ busy: false, note: savedNote(out) });
    } catch {
      setFiles({ busy: false, note: "Couldn't write the files. Check the space on your disk and try again." });
    }
  };

  const upload = async (f: File) => {
    setNote(null);
    try {
      if (f.size > 20 * 1024 * 1024) throw new Error("too big");
      const raw = JSON.parse(await f.text()) as Partial<ExportFile>;
      if (raw.app !== "prefill-tasks" || !Array.isArray(raw.tasks) || !Array.isArray(raw.lists)) throw new Error("not ours");
      const listIds: string[] = [];
      const ls: List[] = [];
      for (const l of raw.lists) {
        const n = normalize(l);
        if (n?.type === "list" && typeof l.id === "string") (ls.push(n), listIds.push(l.id));
      }
      const ts = raw.tasks.map(normalize).filter((t): t is Task => t?.type === "task");
      const n = store.importAll({ lists: ls, listIds, tasks: ts });
      setNote(`Added ${n === 1 ? "1 task" : `${n} tasks`}. They sync in the background.`);
    } catch {
      setNote("That file isn't a prefill tasks export.");
    }
  };

  return (
    <Section id="data" title="Import & export">
      <Row title="Export everything" hint="A JSON file with every task and list. It is not encrypted, so keep it somewhere safe.">
        <button type="button" className="nbtn" onClick={download}>
          Export
        </button>
      </Row>
      {store.files && attached.length > 0 && (
        <Row title="Download all files" hint={files.note || "Every attached file, in a folder per task or as zips. Decrypted on this device."}>
          <button type="button" className="nbtn" disabled={files.busy} onClick={() => void downloadFiles()}>
            {files.busy ? "Downloading…" : "Download"}
          </button>
        </Row>
      )}
      <Row title="Import" hint={note ?? "From a prefill tasks export. Adds to what's here; nothing is replaced."}>
        <input ref={file} type="file" accept="application/json,.json" className="hidden" onChange={(e) => (e.target.files?.[0] && void upload(e.target.files[0]), (e.target.value = ""))} />
        <button type="button" className="nbtn" onClick={() => file.current?.click()}>
          Choose a file
        </button>
      </Row>
    </Section>
  );
}
