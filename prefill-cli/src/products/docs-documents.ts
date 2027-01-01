import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { docxBlob } from "../../../prefill-notes/apps/notes-web/src/suite/docx.ts";
import { CliError, flag, hasFlag, numFlag, readTextInput, requirePositional } from "../args.ts";
import { driveCategory, loadDriveItems, type DriveData } from "./drive.ts";
import type { parseCliArgs } from "../args.ts";
import type { PrefillClient } from "../client.ts";
import { DOC_STYLES, markdownToDoc, docToMarkdown, docToPlainText, extractEmbedLinks, countWords } from "./docs-core.ts";

export async function documents(client: PrefillClient, sub: string, parsed: ReturnType<typeof parseCliArgs>): Promise<unknown> {
  switch (sub) {
case "list": {
      let items = (await loadDriveItems(client, ["drive"])).filter((i) => i.data.type === "docs");
      const showTrash = hasFlag(parsed, "trash");
      const parent = flag(parsed, "parent");
      const search = flag(parsed, "search")?.toLowerCase();

      items = items.filter((i) => (showTrash ? Boolean(i.data.driveTrash) : !i.data.driveTrash));
      if (parent !== undefined) items = items.filter((i) => (i.data.parent ?? "") === (parent === "/" ? "" : parent));
      if (hasFlag(parsed, "starred")) items = items.filter((i) => Boolean(i.data.star));
      if (search) {
        items = items.filter(
          (i) => i.data.name.toLowerCase().includes(search) || docToMarkdown(i.data).toLowerCase().includes(search),
        );
      }

      return {
        ok: true,
        count: items.length,
        docs: items.map((i) => {
          const md = docToMarkdown(i.data);
          return {
            id: i.id,
            version: i.version,
            name: i.data.name,
            parent: i.data.parent ?? "",
            style: i.data.docStyle ?? "minimal",
            goal: i.data.goal ?? null,
            words: countWords(md),
            star: Boolean(i.data.star),
            created: i.data.created,
            updated: i.data.updated ?? i.data.created,
          };
        }),
      };
    }
case "get": {
      const id = requirePositional(parsed, 0, "id");
      const format = flag(parsed, "format") ?? "markdown";
      const rec = await client.getRecord<DriveData>("drive", id);
      if (!rec || rec.data.type !== "docs") throw new CliError("not_found", `Document not found: ${id}`, { status: 404 });

      const markdown = docToMarkdown(rec.data);
      const document = rec.data.document ?? markdownToDoc(markdown);
      const content = format === "json" ? document : format === "text" ? docToPlainText(document) : markdown;

      return {
        ok: true,
        doc: {
          id: rec.id,
          version: rec.version,
          name: rec.data.name,
          parent: rec.data.parent ?? "",
          style: rec.data.docStyle ?? "minimal",
          goal: rec.data.goal ?? null,
          links: rec.data.links ?? extractEmbedLinks(document),
          words: countWords(markdown),
          format,
          content,
          created: rec.data.created,
          updated: rec.data.updated ?? rec.data.created,
        },
      };
    }
case "create": {
      const name = requirePositional(parsed, 0, "name");
      const body = (await readTextInput(flag(parsed, "body"))) ?? "";
      const parent = flag(parsed, "parent") ?? "";
      const style = flag(parsed, "style");
      const goal = numFlag(parsed, "goal");
      if (style && !DOC_STYLES.has(style)) {
        throw new CliError("invalid_argument", `Invalid doc style "${style}". Expected one of: ${[...DOC_STYLES].join(", ")}`);
      }
      if (goal !== undefined && goal < 10) {
        throw new CliError("invalid_argument", "Word goal must be at least 10.");
      }

      const document = markdownToDoc(body);
      const links = extractEmbedLinks(document);
      const now = Date.now();
      const id = randomUUID();
      const data: DriveData = {
        type: "docs",
        name,
        created: now,
        updated: now,
        document,
        ...(parent ? { parent } : {}),
        ...(style && style !== "minimal" ? { docStyle: style } : {}),
        ...(goal !== undefined ? { goal } : {}),
        ...(links.length > 0 ? { links } : {}),
      };
      const written = await client.putRecord("drive", id, 0, data, "record");
      return {
        ok: true,
        action: "create",
        doc: {
          id,
          version: written.version,
          name: data.name,
          style: data.docStyle ?? "minimal",
          goal: data.goal ?? null,
          words: countWords(body),
        },
      };
    }
case "update": {
      const id = requirePositional(parsed, 0, "id");
      const rec = await client.getRecord<DriveData>("drive", id);
      if (!rec || rec.data.type !== "docs") throw new CliError("not_found", `Document not found: ${id}`, { status: 404 });

      const name = flag(parsed, "name");
      const bodyArg = await readTextInput(flag(parsed, "body"));
      const appendArg = await readTextInput(flag(parsed, "append"));
      const style = flag(parsed, "style");
      const goal = numFlag(parsed, "goal");

      if (style && !DOC_STYLES.has(style)) {
        throw new CliError("invalid_argument", `Invalid doc style "${style}".`);
      }

      let nextDoc = rec.data.document ?? markdownToDoc(rec.data.body ?? "");
      if (bodyArg !== undefined) {
        nextDoc = markdownToDoc(bodyArg);
      } else if (appendArg !== undefined) {
        const currentMd = docToMarkdown(rec.data);
        nextDoc = markdownToDoc(currentMd ? `${currentMd}\n\n${appendArg}` : appendArg);
      }

      const links = extractEmbedLinks(nextDoc);
      const next: DriveData = {
        ...rec.data,
        name: name ?? rec.data.name,
        body: undefined,
        document: nextDoc,
        links: links.length > 0 ? links : undefined,
        updated: Date.now(),
        ...(style !== undefined ? { docStyle: style === "minimal" ? undefined : style } : {}),
        ...(goal !== undefined ? { goal: goal >= 10 ? goal : undefined } : {}),
      };
      const written = await client.putRecord("drive", id, rec.version, next, driveCategory(next));
      const md = docToMarkdown(next);
      return {
        ok: true,
        action: "update",
        doc: { id, version: written.version, name: next.name, words: countWords(md) },
      };
    }
case "export": {
      const id = requirePositional(parsed, 0, "id");
      const outPath = requirePositional(parsed, 1, "outPath");
      const format = (flag(parsed, "format") ?? (outPath.endsWith(".docx") ? "docx" : "md")).toLowerCase();
      const rec = await client.getRecord<DriveData>("drive", id);
      if (!rec || rec.data.type !== "docs") throw new CliError("not_found", `Document not found: ${id}`, { status: 404 });

      if (format === "docx") {
        const doc = rec.data.document ?? markdownToDoc(rec.data.body ?? "");
        const blob = docxBlob(rec.data.name, doc);
        const bytes = new Uint8Array(await blob.arrayBuffer());
        await writeFile(outPath, bytes);
        return { ok: true, action: "export", id, format: "docx", bytes: bytes.length, outPath };
      }
      if (format === "md" || format === "markdown") {
        const md = docToMarkdown(rec.data);
        await writeFile(outPath, md, "utf8");
        return { ok: true, action: "export", id, format: "md", bytes: Buffer.byteLength(md, "utf8"), outPath };
      }
      throw new CliError("invalid_argument", `Unsupported export format: ${format}. Expected md or docx.`);
    }
case "trash": {
      const id = requirePositional(parsed, 0, "id");
      const rec = await client.getRecord<DriveData>("drive", id);
      if (!rec || rec.data.type !== "docs") throw new CliError("not_found", `Document not found: ${id}`, { status: 404 });
      const written = await client.putRecord("drive", id, rec.version, { ...rec.data, driveTrash: Date.now() }, "trash");
      return { ok: true, action: "trash", id, version: written.version };
    }
case "delete": {
      const id = requirePositional(parsed, 0, "id");
      const rec = await client.getRecord<DriveData>("drive", id);
      if (!rec || rec.data.type !== "docs") throw new CliError("not_found", `Document not found: ${id}`, { status: 404 });
      await client.deleteRecord("drive", id, rec.version);
      return { ok: true, action: "delete", id };
    }
default:
      throw new CliError("unknown_command", `Unknown docs subcommand: ${sub}. Expected list, get, create, update, export, trash, delete.`);
  }
}
