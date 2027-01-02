import type { Editor, Range } from "@tiptap/react";
import { Extension } from "@tiptap/core";
import Suggestion, { type SuggestionKeyDownProps, type SuggestionProps } from "@tiptap/suggestion";
import { docDate } from "./docs-date";

// ── Slash commands for Docs ──

type DocCmd = { title: string; hint?: string; keywords: string; run: (e: Editor, r: Range) => void };

function docCommands(sheets: { id: string; name: string }[], pickImage?: () => void): DocCmd[] {
  const line = (e: Editor, r: Range) => e.chain().focus().deleteRange(r);
  return [
    { title: "Text", hint: "plain", keywords: "paragraph normal", run: (e, r) => line(e, r).setParagraph().run() },
    { title: "Heading 1", hint: "H1", keywords: "title large heading", run: (e, r) => line(e, r).setHeading({ level: 1 }).run() },
    { title: "Heading 2", hint: "H2", keywords: "subtitle heading", run: (e, r) => line(e, r).setHeading({ level: 2 }).run() },
    { title: "Heading 3", hint: "H3", keywords: "heading small", run: (e, r) => line(e, r).setHeading({ level: 3 }).run() },
    { title: "Heading 4", hint: "H4", keywords: "heading subheading", run: (e, r) => line(e, r).setHeading({ level: 4 }).run() },
    { title: "Checklist", hint: "[]", keywords: "checklist todo task checkbox", run: (e, r) => line(e, r).toggleTaskList().run() },
    { title: "Bulleted list", hint: "-", keywords: "unordered points ul", run: (e, r) => line(e, r).toggleBulletList().run() },
    { title: "Numbered list", hint: "1.", keywords: "ordered ol steps", run: (e, r) => line(e, r).toggleOrderedList().run() },
    { title: "Quote", hint: ">", keywords: "blockquote callout cite", run: (e, r) => line(e, r).toggleBlockquote().run() },
    { title: "Code block", hint: "```", keywords: "code pre snippet", run: (e, r) => line(e, r).toggleCodeBlock().run() },
    { title: "Divider", hint: "---", keywords: "rule hr line separator", run: (e, r) => line(e, r).setHorizontalRule().run() },
    { title: "Page break", hint: "⏎", keywords: "pagebreak page break new page", run: (e, r) => line(e, r).insertContent([{ type: "pageBreak" }, { type: "paragraph" }]).run() },
    { title: "Today's date", hint: "date", keywords: "today date now calendar", run: (e, r) => line(e, r).insertContent(docDate()).run() },
    { title: "Table", hint: "3×3", keywords: "grid rows columns table", run: (e, r) => line(e, r).insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
    ...(pickImage ? [{ title: "Image", hint: "img", keywords: "image picture photo upload", run: (e: Editor, r: Range) => { line(e, r).run(); pickImage(); } }] : []),
    ...sheets.map(
      (s): DocCmd => ({
        title: `Live table: ${s.name}`,
        hint: "Sheets",
        keywords: "sheet spreadsheet embed budget linked",
        run: (e, r) => line(e, r).insertContent([{ type: "sheetEmbed", attrs: { id: s.id } }, { type: "paragraph" }]).run(),
      }),
    ),
  ];
}

function placePopup(el: HTMLElement, rect?: (() => DOMRect | null) | null) {
  const r = rect?.();
  if (!r) return;
  el.style.position = "fixed";
  el.style.zIndex = "60";
  const h = el.offsetHeight;
  const below = r.bottom + 6;
  el.style.top = `${below + h > innerHeight - 8 ? Math.max(8, r.top - h - 6) : below}px`;
  el.style.left = `${Math.max(8, Math.min(r.left, innerWidth - 276))}px`;
}

export function docSlash(sheets: () => { id: string; name: string }[], pickImage?: () => void) {
  return Extension.create({
    name: "docSlash",
    addProseMirrorPlugins() {
      const options = sheets;
      return [
        Suggestion<DocCmd, DocCmd>({
          editor: this.editor,
          char: "/",
          allow: ({ state, range }) => !state.doc.resolve(range.from).parent.type.spec.code,
          items: ({ query }) => {
            const all = docCommands(options(), pickImage);
            const q = query.trim().toLowerCase();
            if (!q) return all.slice(0, 12);
            return all.filter((c) => c.title.toLowerCase().includes(q) || c.keywords.includes(q)).slice(0, 10);
          },
          command: ({ editor, range, props }) => props.run(editor, range),
          render: () => {
            let el: HTMLDivElement | null = null;
            let current: SuggestionProps<DocCmd, DocCmd> | null = null;
            let at = 0;
            const draw = () => {
              if (!el || !current) return;
              el.innerHTML = "";
              current.items.forEach((c, i) => {
                const b = document.createElement("button");
                b.type = "button";
                b.setAttribute("role", "option");
                b.setAttribute("aria-selected", String(i === at));
                b.className = i === at ? "on" : "";
                const label = document.createElement("span");
                label.textContent = c.title;
                b.append(label);
                if (c.hint) {
                  const hint = document.createElement("kbd");
                  hint.textContent = c.hint;
                  b.append(hint);
                }
                b.addEventListener("mousedown", (e) => e.preventDefault());
                b.addEventListener("click", () => current && current.command(c));
                el!.append(b);
              });
            };
            const close = () => {
              el?.remove();
              el = null;
              current = null;
            };
            return {
              onStart: (p) => {
                current = p;
                at = 0;
                el = document.createElement("div");
                el.className = "doc-slash";
                el.setAttribute("role", "listbox");
                el.setAttribute("aria-label", "Insert block");
                document.body.append(el);
                draw();
                requestAnimationFrame(() => el && placePopup(el, p.clientRect));
              },
              onUpdate: (p) => {
                current = p;
                at = 0;
                draw();
                requestAnimationFrame(() => el && placePopup(el, p.clientRect));
              },
              onKeyDown: (p: SuggestionKeyDownProps) => {
                if (!current || !el) return false;
                const n = current.items.length;
                if (!n) return p.event.key === "Escape" ? (close(), true) : false;
                if (p.event.key === "ArrowDown") return (at = (at + 1) % n), draw(), true;
                if (p.event.key === "ArrowUp") return (at = (at - 1 + n) % n), draw(), true;
                if (p.event.key === "Enter" || p.event.key === "Tab") return current.command(current.items[at]), true;
                if (p.event.key === "Escape") return close(), true;
                return false;
              },
              onExit: close,
            };
          },
        }),
      ];
    },
  });
}
