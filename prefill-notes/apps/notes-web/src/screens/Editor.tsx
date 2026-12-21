import { EditorContent, useEditor, type Editor as TiptapEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "@tiptap/markdown";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Placeholder } from "@tiptap/extensions";
import { Formatting, type Tool } from "./Formatting";
import { useEffect, useRef, useState } from "react";
import { SlashCommand } from "./slash";
import { DrawingEmbed, DrawingsCtx, type DrawingsApi } from "./drawing";
import { Backlinks } from "./Backlinks";
import { DropFiles, FileEmbed, PageLink, PageLinkPicker, Sticker } from "./embeds";
import type { Entry, Page } from "../notes/types";
import { burstOn } from "../celebrate";
import { ChecklistProgress } from "./checklistProgress";
import { createTask } from "../cross";
import { Icon } from "../icons";

export type EditorDrawings = DrawingsApi & { create: () => string; createPage: (title: string) => string };

const PAPERS: [NonNullable<Page["paper"]>, string][] = [
  ["plain", "Plain"],
  ["dotted", "Dotted"],
  ["ruled", "Ruled"],
  ["grid", "Grid"],
];
const FONTS: [NonNullable<Page["font"]>, string][] = [
  ["sans", "Sans"],
  ["serif", "Serif"],
  ["mono", "Mono"],
  ["hand", "Hand"],
];

/** Where the selection bubble should sit, in viewport pixels. */
function bubbleSpot(editor: TiptapEditor): { top: number; left: number } | null {
  const { from, to, empty } = editor.state.selection;
  if (empty) return null;
  try {
    const a = editor.view.coordsAtPos(from);
    const b = editor.view.coordsAtPos(to);
    const mid = (a.left + b.right) / 2;
    const half = Math.min(230, window.innerWidth / 2);
    const left = Math.min(Math.max(mid, half), window.innerWidth - half);
    const top = Math.min(a.top, b.top) - 46;
    return { top: top < 6 ? Math.max(a.bottom, b.bottom) + 10 : top, left };
  } catch {
    return null;
  }
}

export function Editor({
  page,
  onChange,
  drawings,
  focusMode,
  onToggleFocus,
}: {
  page: Entry<Page>;
  onChange: (patch: Partial<Pick<Page, "title" | "body" | "paper" | "font">>) => void;
  drawings: EditorDrawings;
  focusMode?: boolean;
  onToggleFocus?: () => void;
}) {
  const [tool, setTool] = useState<Tool | null>(null);
  const [floating, setFloating] = useState<{ top: number; left: number } | null>(null);
  const [styleOpen, setStyleOpen] = useState(false);
  const [toast, setToast] = useState("");
  const [busy, setBusy] = useState(false);
  const title = useRef<HTMLInputElement>(null);
  const { body } = page.data;
  const paper = page.data.paper ?? "plain";
  const font = page.data.font ?? "sans";
  /** The markdown we last handed up, so we can tell our own edits from ones that arrive from elsewhere. */
  const emitted = useRef(body);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const drawingsRef = useRef(drawings);
  drawingsRef.current = drawings;

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        // Only these schemes become live links; anything else (javascript:, data:) is refused.
        link: { openOnClick: false, autolink: true, protocols: ["http", "https", "mailto"], HTMLAttributes: { rel: "noopener noreferrer nofollow", target: "_blank" } },
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Placeholder.configure({ placeholder: "Write, or press / for commands" }),
      ChecklistProgress,
      DrawingEmbed,
      FileEmbed,
      PageLink,
      Sticker,
      DropFiles.configure({ add: (f) => drawingsRef.current.addFile(f), tooBig: (n) => alert(`${n === 1 ? "That file" : "Those files"} couldn't be added: empty, too large, or out of storage.`) }),
      PageLinkPicker.configure({
        pages: () => [...drawingsRef.current.pages.values()],
        self: () => page.id,
        create: (title) => drawingsRef.current.createPage(title),
      }),
      SlashCommand.configure({
        drawings: {
          list: () =>
            [...drawingsRef.current.pages.values()]
              .filter((p) => p.data.kind === "canvas")
              .sort((a, b) => b.data.updated - a.data.updated)
              .map((p) => ({ id: p.id, title: p.data.title })),
          create: () => drawingsRef.current.create(),
        },
      }),
      Markdown,
    ],
    content: body,
    contentType: "markdown",
    shouldRerenderOnTransaction: true,
    editorProps: {
      attributes: { "aria-label": "Page text", role: "textbox", "aria-multiline": "true", class: "page-body" },
    },
    onUpdate: ({ editor }) => {
      const md = editor.getMarkdown();
      emitted.current = md;
      onChangeRef.current({ body: md });
    },
    onSelectionUpdate: ({ editor }) => setFloating(bubbleSpot(editor)),
    onTransaction: ({ editor }) => {
      // typing, checking a box or scrolling can move the selection under the bubble
      if (!editor.state.selection.empty) setFloating(bubbleSpot(editor));
    },
  });

  // A change that came from another device (not from us) replaces the document.
  useEffect(() => {
    if (!editor || body === emitted.current) return;
    emitted.current = body;
    editor.commands.setContent(body, { contentType: "markdown", emitUpdate: false });
  }, [body, editor]);

  // Keep the selection bubble above the selection while the page scrolls or resizes.
  useEffect(() => {
    if (!editor) return;
    const update = () => setFloating(bubbleSpot(editor));
    addEventListener("resize", update);
    addEventListener("scroll", update, true);
    return () => {
      removeEventListener("resize", update);
      removeEventListener("scroll", update, true);
    };
  }, [editor]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 4200);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (!tool) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") setTool(null);
    };
    addEventListener("keydown", close);
    return () => removeEventListener("keydown", close);
  }, [tool]);

  const placed = useRef(false);
  useEffect(() => {
    if (placed.current || !editor) return;
    placed.current = true;
    if (!page.data.title) title.current?.focus();
    else if (!page.data.body) editor.commands.focus("start");
  }, [editor]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!editor) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k" && editor.isFocused) {
        e.preventDefault();
        setTool("Web link");
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [editor]);

  async function turnIntoTask() {
    if (!editor || busy) return;
    const { from, to } = editor.state.selection;
    const text = editor.state.doc.textBetween(from, to, " ").replace(/\s+/g, " ").trim();
    if (!text) return;
    setBusy(true);
    try {
      const title = page.data.title || "Untitled";
      const url = location.origin + "/notes/#" + page.id;
      await createTask({
        title: text.slice(0, 160),
        notes: `From note “${title}”: ${text}\n${url}`,
      });
      setToast(`Added to Tasks · “${text.slice(0, 48)}${text.length > 48 ? "…" : ""}”`);
    } catch {
      setToast("Couldn't add the task. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <DrawingsCtx.Provider value={drawings}>
      {editor && (
        <Formatting
          editor={editor}
          id={page.id}
          drawings={drawings}
          tool={tool}
          setTool={setTool}
          floating={floating}
          onTurnIntoTask={turnIntoTask}
        />
      )}
      <article
        className={`enter-fade note-paper paper-${paper} font-${font} mx-auto max-w-[780px] px-6 pt-7 pb-16 sm:px-10 sm:pt-10`}
        onClickCapture={(e) => {
          const target = e.target;
          if (target instanceof HTMLInputElement && target.type === "checkbox" && target.checked && target.closest('ul[data-type="taskList"]')) {
            burstOn(target, { count: 22, distance: 48, size: 4 });
          }
        }}
      >
        <div className="note-secondary mb-4 flex flex-wrap items-center justify-end gap-1.5" data-no-print>
          <button
            type="button"
            className="action h-8 gap-1.5 px-2.5 text-[12.5px]"
            title="Insert a block, drawing, file or sticker"
            onClick={() => {
              setStyleOpen(false);
              setTool("Insert");
            }}
          >
            <Icon name="plus" />
            Insert
          </button>
          <button
            type="button"
            className="action h-8 gap-1.5 px-2.5 text-[12.5px]"
            aria-expanded={styleOpen}
            title="Paper and typeface"
            onClick={() => setStyleOpen((v) => !v)}
          >
            Aa Page style
          </button>
          {onToggleFocus && (
            <button type="button" className="action h-8 gap-1.5 px-2.5 text-[12.5px]" title="Distraction-free writing (Alt Shift F)" onClick={onToggleFocus}>
              <Icon name="sidebar" />
              {focusMode ? "Exit focus" : "Focus"}
            </button>
          )}
        </div>
        {styleOpen && (
          <div className="mb-5 flex flex-col gap-3 border border-hair bg-paper/80 p-3 text-[12.5px]" role="group" aria-label="Page style">
            <div className="flex flex-wrap items-center gap-2">
              <span className="w-12 font-mono text-[11px] uppercase tracking-[0.08em] text-muted">Paper</span>
              {PAPERS.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={paper === id}
                  className={`h-8 border border-ink px-2.5 ${paper === id ? "bg-ink text-paper" : "bg-paper hover:bg-side"}`}
                  onClick={() => onChange({ paper: id === "plain" ? undefined : id })}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="w-12 font-mono text-[11px] uppercase tracking-[0.08em] text-muted">Type</span>
              {FONTS.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={font === id}
                  className={`h-8 border border-ink px-2.5 ${font === id ? "bg-ink text-paper" : "bg-paper hover:bg-side"}`}
                  onClick={() => onChange({ font: id === "sans" ? undefined : id })}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
        <input
          ref={title}
          aria-label="Page title"
          value={page.data.title}
          onChange={(e) => onChange({ title: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              editor?.chain().focus("start").run();
            }
          }}
          placeholder="Untitled"
          className="w-full bg-transparent text-[32px] leading-tight font-semibold tracking-[-0.025em] outline-none placeholder:text-muted/50"
        />

        <EditorContent editor={editor} className="note-paper mt-5 min-h-[60dvh]" />
        <Backlinks id={page.id} pages={drawings.pages} open={drawings.open} />
      </article>
      {toast && (
        <div role="status" className="fixed bottom-12 left-1/2 z-50 -translate-x-1/2 whitespace-nowrap bg-ink px-4 py-2.5 text-[13px] text-paper shadow-[3px_3px_0_var(--color-hair)]">
          {toast}
        </div>
      )}
    </DrawingsCtx.Provider>
  );
}
