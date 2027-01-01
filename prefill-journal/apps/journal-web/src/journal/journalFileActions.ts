import { api, ApiError, errorMessage } from "../api";
import { reference } from "../DrivePicker";
import { report } from "../report";
import { fileKind, holdUrl, maxFileBytes, readFile, shrinkPhoto, storageInfo, uploadFile } from "./files";
import { isJournal, MAX_PRINTS, type Entry, type Page, type Print } from "./types";
import type { AddProblem } from "./journalStorageConfig";
import type { useJournalStorage } from "./useJournalStorage";

type PrintActions = Pick<ReturnType<typeof useJournalStorage>,
  "entries" | "developing" | "create" | "touch" | "chains" | "refused" | "dirty" | "setState"
> & {
  pageFor: (journal: string, day: string) => Entry<Page> | undefined;
  setPrints: (journal: string, day: string, change: (prints: Print[]) => Print[]) => void;
};

export function journalFileActions({
  entries, developing, create, touch, chains, refused, dirty, setState, pageFor, setPrints,
}: PrintActions) {
  /**
   * Stick files onto a day's page. Each one is encrypted here, then kept as a record of its own
   * (small ones) or in object storage (big ones), and its print develops while that happens.
   * Photos bigger than the size a page needs are resized first. Returns what couldn't be added.
   */
  async function addFiles(journal: string, day: string, files: File[], pageWidth = 600): Promise<AddProblem[]> {
    const j = entries.current.get(journal);
    if (!j || !isJournal(j)) return [];
    const problems: AddProblem[] = [];
    const room = MAX_PRINTS - (pageFor(journal, day)?.data.prints?.length ?? 0);
    if (files.length > room) {
      for (const f of files.slice(Math.max(room, 0))) problems.push({ name: f.name || "file", why: `A page holds ${MAX_PRINTS} prints.` });
      files = files.slice(0, Math.max(room, 0));
    }
    let max: number;
    let external: boolean;
    try {
      external = (await storageInfo()).enabled;
      max = await maxFileBytes();
    } catch (e) {
      return [...problems, ...files.map((f) => ({ name: f.name || "file", why: errorMessage(e) }))];
    }
    const style = j.data.printStyle ?? "instant";
    const stick = j.data.stick ?? "tape";
    await Promise.all(
      files.map(async (picked) => {
        const name = picked.name || "file";
        const link=reference(picked)
        if(link){
          if(!entries.current.has(link.id))create(link.meta,link.id)
          setPrints(journal,day,ps=>ps.some(p=>p.file===link.id)?ps:[...ps,{file:link.id,style,stick,x:0.12,y:96+ps.length*42,tilt:-2}])
          return
        }
        const f = await shrinkPhoto(picked);
        if (f.size === 0) return problems.push({ name, why: "It's empty." });
        if (f.size > max) return problems.push({ name, why: `It's over ${Math.round(max / 1024 / 1024)} MB.` });
        const id = crypto.randomUUID();
        if (fileKind(f.type, f.name) === "image") holdUrl(id, f);
        // The print goes on the page straight away, blank, and develops as the file is kept.
        const placed = pageFor(journal, day)?.data.prints ?? [];
        const n = placed.length;
        const x = Math.min(0.62, Math.max(0.04, 0.5 - (180 / pageWidth) * 0.5 + (n % 2 ? 0.22 : -0.18)));
        developing.current.set(id, 0);
        setPrints(journal, day, (ps) => [...ps, { file: id, style, stick, x, y: 96 + Math.floor(n / 2) * 250 + (n % 2) * 40, tilt: n % 2 ? 2.5 : -2 }]);
        try {
          if (external) {
            await uploadFile(id, f, (step) => (developing.current.set(id, step), touch()));
            create({ type: "file", name: f.name || name, mime: f.type || "application/octet-stream", size: f.size, data: "", ext: true, created: Date.now() }, id);
          } else {
            const rec = await readFile(f);
            if (!rec) throw new ApiError("invalid_blob", 400);
            developing.current.set(id, 1);
            touch();
            create({ ...rec, created: Date.now() }, id);
            await chains.current.get(id);
            const no = refused.current.get(id);
            if (no) {
              refused.current.delete(id);
              entries.current.delete(id);
              dirty.current.delete(id);
              setState({ save: dirty.current.size ? { kind: "saving" } : { kind: "saved" } });
              throw no;
            }
          }
          developing.current.delete(id);
          touch();
        } catch (e) {
          developing.current.delete(id);
          if (external) void api.deleteBlob(id).catch(() => {}); // free room reserved by a half-done upload
          if (!(e instanceof ApiError && e.status !== 0 && e.status < 500)) void report("upload", e, { size: f.size > 50 << 20 ? ">50MB" : f.size > 10 << 20 ? ">10MB" : "<=10MB" });
          setPrints(journal, day, (ps) => ps.filter((p) => p.file !== id));
          problems.push({ name, why: errorMessage(e) });
        }
      }),
    );
    return problems;
  }

  return { addFiles };
}
