import { randomUUID } from "node:crypto";
import { COVERS, PAGE_COUNTS, PAPERS, PENS, SIZES, type Entry, type Journal, type Page } from "../../../prefill-journal/apps/journal-web/src/journal/types.ts";
import { destinationError, entryText } from "../../../prefill-journal/apps/journal-web/src/journal/entries.ts";
import { dayKey } from "../../../prefill-tasks/apps/tasks-web/src/tasks/dates.ts";
import { boolFlag, CliError, flag, hasFlag, numFlag, readTextInput, requirePositional } from "../args.ts";
import type { parseCliArgs } from "../args.ts";
import type { PrefillClient } from "../client.ts";
import { loadAll, ensureJournal, normalizeDay } from "./journal-core.ts";

export async function entries(client: PrefillClient, sub: string, parsed: ReturnType<typeof parseCliArgs>): Promise<unknown> {
  switch (sub) {
case "journals": {
      const action = parsed.positionals[0];
      const { journals, pages } = await loadAll(client);
      if (!action || action === "list") {
        const live = journals.filter((j) => !j.data.trashed);
        return {
          ok: true,
          journals: live.map((j) => ({
            id: j.id,
            version: j.version,
            ...j.data,
            entryCount: pages.filter((p) => !p.data.trashed && p.data.journal === j.id).length,
          })),
        };
      }
      if (action === "create") {
        const name = requirePositional(parsed, 1, "name");
        const cover = (flag(parsed, "cover") ?? "leather") as Journal["cover"];
        const size = (flag(parsed, "size") ?? "a5") as Journal["size"];
        const paper = (flag(parsed, "paper") ?? "lined") as Journal["paper"];
        const pagesCount = (numFlag(parsed, "pages") ?? 192) as Journal["pages"];
        if (!COVERS.includes(cover)) throw new CliError("invalid_argument", `Invalid cover: ${cover}`);
        if (!SIZES.includes(size)) throw new CliError("invalid_argument", `Invalid size: ${size}`);
        if (!PAPERS.includes(paper)) throw new CliError("invalid_argument", `Invalid paper: ${paper}`);
        if (!PAGE_COUNTS.includes(pagesCount)) throw new CliError("invalid_argument", `Invalid pages: ${pagesCount}`);

        const id = randomUUID();
        const data: Journal = {
          type: "journal",
          name,
          cover,
          size,
          paper,
          pages: pagesCount,
          band: true,
          ribbon: true,
          prompts: false,
          colour: false,
          volume: 1,
          created: Date.now(),
        };
        const written = await client.putRecord("journal", id, 0, data, "record");
        return { ok: true, action: "journals:create", journal: { id, version: written.version, ...data } };
      }
      throw new CliError("unknown_command", `Unknown journals action: ${action}`);
    }
case "list": {
      const { journals, pages, files } = await loadAll(client);
      const showTrash = hasFlag(parsed, "trash");
      const jRef = flag(parsed, "journal");
      const from = flag(parsed, "from");
      const to = flag(parsed, "to");
      const mood = flag(parsed, "mood");
      const starred = boolFlag(parsed, "starred");
      const search = flag(parsed, "search")?.toLowerCase();

      const fileName = (id: string) => files.find((f) => f.id === id)?.data.name ?? "";
      const journalNames = new Map(journals.map((j) => [j.id, j.data.name]));

      let result = pages.filter((p) => (showTrash ? Boolean(p.data.trashed) : !p.data.trashed));
      if (jRef) {
        const j = await ensureJournal(client, journals, jRef);
        result = result.filter((p) => p.data.journal === j.id);
      }
      if (from) result = result.filter((p) => p.data.day >= from);
      if (to) result = result.filter((p) => p.data.day <= to);
      if (mood) result = result.filter((p) => p.data.mood === mood);
      if (starred !== undefined) result = result.filter((p) => Boolean(p.data.starred) === starred);
      if (search) result = result.filter((p) => entryText(p.data, fileName).toLowerCase().includes(search));

      return {
        ok: true,
        count: result.length,
        entries: result.map((p) => ({
          id: p.id,
          version: p.version,
          journal: p.data.journal,
          journalName: journalNames.get(p.data.journal) ?? null,
          day: p.data.day,
          mood: p.data.mood ?? null,
          starred: Boolean(p.data.starred),
          printsCount: p.data.prints?.length ?? 0,
          preview: p.data.body.slice(0, 160),
          created: p.data.created,
          updated: p.data.updated,
        })),
      };
    }
case "get": {
      const ref = requirePositional(parsed, 0, "dayOrId");
      const { journals, pages } = await loadAll(client);
      const jRef = flag(parsed, "journal");

      let entry: Entry<Page> | undefined;
      if (ref.toLowerCase() === "today" || /^\d{4}-\d{2}-\d{2}$/.test(ref)) {
        const day = normalizeDay(ref);
        const j = jRef ? await ensureJournal(client, journals, jRef) : journals.find((x) => !x.data.trashed && !x.data.shelved);
        entry = pages.find((p) => !p.data.trashed && p.data.day === day && (!j || p.data.journal === j.id));
      } else {
        entry = pages.find((p) => p.id === ref);
      }
      if (!entry) throw new CliError("not_found", `Journal entry not found: ${ref}`, { status: 404 });
      return { ok: true, entry: { id: entry.id, version: entry.version, ...entry.data } };
    }
case "write": {
      const day = normalizeDay(requirePositional(parsed, 0, "day"));
      const { journals, pages } = await loadAll(client);
      const journal = await ensureJournal(client, journals, flag(parsed, "journal"));
      const existing = pages.find((p) => !p.data.trashed && p.data.journal === journal.id && p.data.day === day);

      const bodyArg = await readTextInput(flag(parsed, "body"));
      const appendArg = await readTextInput(flag(parsed, "append"));
      const mood = flag(parsed, "mood");
      const pen = flag(parsed, "pen") as Page["pen"] | undefined;
      const starred = boolFlag(parsed, "starred");
      if (pen && !PENS.includes(pen)) throw new CliError("invalid_argument", `Invalid pen: ${pen}`);

      const now = Date.now();
      if (existing) {
        const nextBody =
          bodyArg !== undefined
            ? bodyArg
            : appendArg !== undefined
              ? existing.data.body
                ? `${existing.data.body}\n\n${appendArg}`
                : appendArg
              : existing.data.body;
        const updated: Page = {
          ...existing.data,
          body: nextBody,
          updated: now,
          ...(mood !== undefined ? { mood: mood || undefined } : {}),
          ...(pen !== undefined ? { pen } : {}),
          ...(starred !== undefined ? { starred: starred || undefined } : {}),
        };
        const written = await client.putRecord("journal", existing.id, existing.version, updated, "record");
        return { ok: true, action: "write", created: false, entry: { id: existing.id, version: written.version, ...updated } };
      }

      const err = destinationError(journal, day, dayKey(new Date()), pages);
      if (err) throw new CliError("invalid_entry", err);

      const id = randomUUID();
      const body = bodyArg ?? appendArg ?? "";
      const data: Page = {
        type: "page",
        journal: journal.id,
        day,
        body,
        created: now,
        updated: now,
        ...(mood ? { mood } : {}),
        ...(pen ? { pen } : {}),
        ...(starred ? { starred: true } : {}),
      };
      const written = await client.putRecord("journal", id, 0, data, "record");
      return { ok: true, action: "write", created: true, entry: { id, version: written.version, ...data } };
    }
  }
}
