import { randomUUID } from "node:crypto";
import type { Entry, Notebook, Page } from "../../../prefill-notes/apps/notes-web/src/notes/types.ts";
import { pathOf, trashGroups } from "../../../prefill-notes/apps/notes-web/src/notes/tree.ts";
import { plainText, wordCount } from "../../../prefill-notes/apps/notes-web/src/notes/text.ts";
import { backlinks, linksOf } from "../../../prefill-notes/apps/notes-web/src/notes/links.ts";
import { boolFlag, CliError, flag, hasFlag, readTextInput, requirePositional } from "../args.ts";
import type { parseCliArgs } from "../args.ts";
import type { PrefillClient } from "../client.ts";
import { loadAll, resolveNotebookId } from "./notes-core.ts";

export async function content(client: PrefillClient, sub: string, parsed: ReturnType<typeof parseCliArgs>): Promise<unknown> {
  switch (sub) {
case "list": {
      const { notebooks, pages } = await loadAll(client);
      const showTrash = hasFlag(parsed, "trash");
      const starredOnly = boolFlag(parsed, "starred");
      const nbRef = flag(parsed, "notebook");
      const search = flag(parsed, "search")?.toLowerCase();

      if (showTrash) {
        const groups = trashGroups([...notebooks, ...pages]);
        return { ok: true, trash: groups };
      }

      let result = pages.filter((p) => !p.data.trash);
      if (nbRef !== undefined) {
        const nbId = resolveNotebookId(notebooks, nbRef);
        result = result.filter((p) => p.data.notebook === nbId);
      }
      if (starredOnly !== undefined) {
        result = result.filter((p) => Boolean(p.data.starred) === starredOnly);
      }
      if (search) {
        result = result.filter(
          (p) => p.data.title.toLowerCase().includes(search) || plainText(p.data.body).toLowerCase().includes(search),
        );
      }
      result.sort((a, b) => (b.data.updated ?? 0) - (a.data.updated ?? 0));

      return {
        ok: true,
        count: result.length,
        pages: result.map((p) => ({
          id: p.id,
          version: p.version,
          title: p.data.title,
          notebook: p.data.notebook,
          notebookPath: p.data.notebook ? pathOf(notebooks, p.data.notebook).map((n) => n.data.name).join("/") : "",
          kind: p.data.kind ?? "markdown",
          starred: Boolean(p.data.starred),
          words: wordCount(p.data.body),
          created: p.data.created,
          updated: p.data.updated,
        })),
      };
    }
case "get": {
      const id = requirePositional(parsed, 0, "id");
      const { notebooks, pages } = await loadAll(client);
      const page = pages.find((p) => p.id === id);
      if (!page) throw new CliError("not_found", `Note page not found: ${id}`, { status: 404 });
      const livePages = pages.filter((p) => !p.data.trash);
      return {
        ok: true,
        page: {
          id: page.id,
          version: page.version,
          ...page.data,
          notebookPath: page.data.notebook ? pathOf(notebooks, page.data.notebook).map((n) => n.data.name).join("/") : "",
          words: wordCount(page.data.body),
          links: linksOf(page.data.body),
          backlinks: backlinks(livePages, page.id).map((b) => ({ id: b.id, title: b.data.title })),
        },
      };
    }
case "create": {
      const title = requirePositional(parsed, 0, "title");
      const { notebooks } = await loadAll(client);
      const notebook = resolveNotebookId(notebooks, flag(parsed, "notebook"));
      const body = (await readTextInput(flag(parsed, "body"))) ?? "";
      const starred = boolFlag(parsed, "starred");
      const paper = flag(parsed, "paper") as Page["paper"] | undefined;
      const font = flag(parsed, "font") as Page["font"] | undefined;
      const now = Date.now();
      const id = randomUUID();
      const data: Page = {
        type: "page",
        notebook,
        title,
        body,
        created: now,
        updated: now,
        ...(starred ? { starred: true } : {}),
        ...(paper ? { paper } : {}),
        ...(font ? { font } : {}),
      };
      const written = await client.putRecord("notes", id, 0, data, "record");
      return { ok: true, action: "create", page: { id, version: written.version, ...data } };
    }
case "update": {
      const id = requirePositional(parsed, 0, "id");
      const { notebooks, pages } = await loadAll(client);
      const entry = pages.find((p) => p.id === id);
      if (!entry) throw new CliError("not_found", `Note page not found: ${id}`, { status: 404 });

      const updated: Page = { ...entry.data, updated: Date.now() };
      const title = flag(parsed, "title");
      if (title !== undefined) updated.title = title;
      const body = await readTextInput(flag(parsed, "body"));
      if (body !== undefined) updated.body = body;
      const append = await readTextInput(flag(parsed, "append"));
      if (append !== undefined) updated.body = updated.body ? `${updated.body}\n${append}` : append;
      const nbRef = flag(parsed, "notebook");
      if (nbRef !== undefined) updated.notebook = resolveNotebookId(notebooks, nbRef);
      const starred = boolFlag(parsed, "starred");
      if (starred !== undefined) updated.starred = starred || undefined;

      const written = await client.putRecord("notes", id, entry.version, updated, updated.trash ? "trash" : "record");
      return { ok: true, action: "update", page: { id, version: written.version, ...updated } };
    }
case "trash": {
      const id = requirePositional(parsed, 0, "id");
      const { pages } = await loadAll(client);
      const entry = pages.find((p) => p.id === id);
      if (!entry) throw new CliError("not_found", `Note page not found: ${id}`, { status: 404 });
      const group = randomUUID();
      const updated: Page = {
        ...entry.data,
        trash: { group, at: Date.now(), name: entry.data.title || "Untitled" },
      };
      const written = await client.putRecord("notes", id, entry.version, updated, "trash");
      return { ok: true, action: "trash", id, group, version: written.version };
    }
case "restore": {
      const groupOrId = requirePositional(parsed, 0, "groupOrId");
      const { notebooks, pages } = await loadAll(client);
      const all: Entry<Notebook | Page>[] = [...notebooks, ...pages];
      const targets = all.filter((e) => e.data.trash && (e.data.trash.group === groupOrId || e.id === groupOrId));
      if (targets.length === 0) throw new CliError("not_found", `No trashed note/notebook matches: ${groupOrId}`, { status: 404 });
      for (const t of targets) {
        const next = { ...t.data };
        delete next.trash;
        await client.putRecord("notes", t.id, t.version, next, "record");
      }
      return { ok: true, action: "restore", restored: targets.map((t) => t.id) };
    }
case "purge": {
      const groupOrId = requirePositional(parsed, 0, "groupOrId");
      const { notebooks, pages } = await loadAll(client);
      const all: Entry<Notebook | Page>[] = [...notebooks, ...pages];
      const targets = all.filter((e) => e.id === groupOrId || e.data.trash?.group === groupOrId);
      if (targets.length === 0) throw new CliError("not_found", `No note/notebook matches: ${groupOrId}`, { status: 404 });
      for (const t of targets) {
        await client.deleteRecord("notes", t.id, t.version);
      }
      return { ok: true, action: "purge", deleted: targets.map((t) => t.id) };
    }
case "search": {
      const query = requirePositional(parsed, 0, "query").toLowerCase();
      const { pages } = await loadAll(client);
      const matches = pages
        .filter((p) => !p.data.trash)
        .filter((p) => p.data.title.toLowerCase().includes(query) || plainText(p.data.body).toLowerCase().includes(query))
        .map((p) => ({
          id: p.id,
          title: p.data.title,
          notebook: p.data.notebook,
          updated: p.data.updated,
          snippet: plainText(p.data.body).slice(0, 200),
        }));
      return { ok: true, query, count: matches.length, matches };
    }
  }
}
