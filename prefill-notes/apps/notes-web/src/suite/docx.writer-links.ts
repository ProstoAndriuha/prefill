import type { WriterContext, WordWriter } from "./docx.writer-context.ts";

export function relFor(context: WriterContext, _parser: WordWriter, href: string): string {
    const found = context.links.find((l) => l.href === href);
    if (found) return found.id;
    const id = `rId${context.nextId++}`;
    context.links.push({ id, href });
    return id;
  }
