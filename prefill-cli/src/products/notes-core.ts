


import type { Entry, FileRec, Notebook, Page } from "../../../prefill-notes/apps/notes-web/src/notes/types.ts";



import { CliError } from "../args.ts";
import { PrefillClient } from "../client.ts";


export type LoadedNotes = {
  notebooks: Entry<Notebook>[];
  pages: Entry<Page>[];
  files: Entry<FileRec>[];
};

export async function loadAll(client: PrefillClient): Promise<LoadedNotes> {
  const rows = await client.listRecords<Record<string, unknown>>("notes");
  const notebooks: Entry<Notebook>[] = [];
  const pages: Entry<Page>[] = [];
  const files: Entry<FileRec>[] = [];
  for (const r of rows) {
    if ("driveTrash" in r.data && r.data.driveTrash) continue;
    const type = r.data.type;
    if (type === "notebook" && typeof r.data.name === "string") {
      notebooks.push({ id: r.id, version: r.version, data: r.data as unknown as Notebook });
    } else if (type === "page" && typeof r.data.body === "string") {
      pages.push({ id: r.id, version: r.version, data: r.data as unknown as Page });
    } else if (type === "file" && typeof r.data.name === "string") {
      files.push({ id: r.id, version: r.version, data: r.data as unknown as FileRec });
    }
  }
  return { notebooks, pages, files };
}

export function resolveNotebookId(notebooks: Entry<Notebook>[], ref: string | undefined): string {
  if (!ref || ref === "/" || ref.toLowerCase() === "root") return "";
  const live = notebooks.filter((n) => !n.data.trash);
  const byId = live.find((n) => n.id === ref);
  if (byId) return byId.id;
  const byName = live.find((n) => n.data.name.toLowerCase() === ref.toLowerCase());
  if (byName) return byName.id;
  throw new CliError("not_found", `Notebook not found: ${ref}`);
}
