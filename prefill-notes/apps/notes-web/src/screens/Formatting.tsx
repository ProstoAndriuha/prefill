import { inkSelection } from "../reading-motion";
import { DrivePicker } from "../DrivePicker";
import { Glyph } from "./Glyph";
import type { Editor } from "@tiptap/react";
import { useRef, useState } from "react";
import type { EditorDrawings } from "./Editor";
import { Dialog } from "./Dialog";
import { COMMANDS } from "./slash";
import { PIXEL_ICON_NAMES, PixelIcon } from "./PageBits";

export type Tool = "Insert" | "Link to page" | "Web link" | "Drawing";

/**
 * Formatting for the selected text. With a selection it floats above it (a compact dark
 * bubble); with nothing selected the page keeps its clean type, apart from the small
 * Insert / Style row the editor shows beside the title.
 */
export function Formatting({
  editor: e,
  drawings,
  id,
  tool,
  setTool,
  floating,
  onTurnIntoTask,
}: {
  editor: Editor;
  drawings: EditorDrawings;
  id: string;
  tool: Tool | null;
  setTool: (tool: Tool | null) => void;
  /** Where the selection bubble sits, or null when nothing is selected. */
  floating: { top: number; left: number } | null;
  onTurnIntoTask?: () => void;
}) {
  const files = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [stickers, setStickers] = useState(false);
  const close = () => {
    setTool(null);
    setStickers(false);
    e.commands.focus();
  };
  function choose(accept: string) {
    if (!files.current) return;
    files.current.accept = accept;
    files.current.click();
  }
  function embed(kind: "drawing" | "fileEmbed", id: string) {
    setTool(null);
    e.chain()
      .focus()
      .insertContent([{ type: kind, attrs: { id } }, { type: "paragraph" }])
      .run();
  }
  function addSticker(name: string) {
    setTool(null);
    setStickers(false);
    e.chain()
      .focus()
      .insertContent([{ type: "sticker", attrs: { name } }, { type: "text", text: " " }])
      .run();
  }
  const active = e.getAttributes("link").href;
  const mark = (name: "bold" | "italic" | "strike" | "code") => {
    inkSelection();
    return e.chain().focus().toggleMark(name).run();
  };

  return (
    <>
      {floating && !tool && (
        <div
          role="toolbar"
          aria-label="Text formatting"
          className="float-toolbar"
          style={{ top: floating.top, left: floating.left, transform: "translateX(-50%)" }}
          onMouseDown={(ev) => {
            if ((ev.target as Element).closest("button")) ev.preventDefault();
          }}
        >
          <button type="button" aria-label="Bold" title="Bold" aria-pressed={e.isActive("bold")} onClick={() => mark("bold")}>
            <Glyph name="bold" />
          </button>
          <button type="button" aria-label="Italic" title="Italic" aria-pressed={e.isActive("italic")} onClick={() => mark("italic")}>
            <Glyph name="italic" />
          </button>
          <button type="button" aria-label="Strikethrough" title="Strikethrough" aria-pressed={e.isActive("strike")} onClick={() => mark("strike")}>
            <Glyph name="strike" />
          </button>
          <button type="button" aria-label="Inline code" title="Inline code" aria-pressed={e.isActive("code")} onClick={() => mark("code")}>
            <Glyph name="code" />
          </button>
          <i />
          <button type="button" aria-label={active ? "Edit link" : "Link"} title="Web link" aria-pressed={!!active} onClick={() => setTool("Web link")}>
            <Glyph name="link" />
          </button>
          <button type="button" aria-label="Link to page" title="Link to another page ([ [)" onClick={() => setTool("Link to page")}>
            <Glyph name="page" />
          </button>
          <button type="button" aria-label="Checklist" title="Checklist" aria-pressed={e.isActive("taskList")} onClick={() => e.chain().focus().toggleTaskList().run()}>
            <Glyph name="checklist" />
          </button>
          {onTurnIntoTask && (
            <>
              <i />
              <button
                type="button"
                title="Send the selected text to Tasks as a linked task"
                aria-label="Turn into task"
                onClick={() => {
                  onTurnIntoTask();
                  e.commands.focus();
                }}
              >
                → Task
              </button>
            </>
          )}
          <button type="button" title="Clear formatting" aria-label="Clear formatting" onClick={() => e.chain().focus().unsetAllMarks().run()}>
            <Glyph name="eraser" />
          </button>
        </div>
      )}
      {!tool && !floating && null}
      <input
        ref={files}
        type="file"
        hidden
        aria-label="Attach file"
        onChange={async (ev) => {
          const f = ev.target.files?.[0];
          ev.target.value = "";
          if (!f) return;
          setTool(null);
          setBusy(true);
          setProblem("");
          try {
            const file = await drawings.addFile(f);
            if (!file) throw Error();
            if (!e.isDestroyed) embed("fileEmbed", file);
          } catch {
            setProblem("Couldn’t attach the file. Check its size and available storage.");
          } finally {
            setBusy(false);
          }
        }}
      />
      {busy && <p role="status">Attaching file…</p>}
      {problem && (
        <button role="alert" onClick={() => setProblem("")}>
          {problem} ×
        </button>
      )}
      {tool === "Insert" && (
        <Dialog title={stickers ? "Add a sticker" : "Insert"} close={close}>
          {stickers ? (
            <>
              <div className="sticker-grid" role="group" aria-label="Pixel stickers">
                {PIXEL_ICON_NAMES.map((name) => (
                  <button key={name} type="button" aria-label={name} title={name} onClick={() => addSticker(name)}>
                    <PixelIcon name={name} size={24} />
                  </button>
                ))}
              </div>
              <button type="button" className="choice border-t border-hair" onClick={() => setStickers(false)}>
                ← Back to insert
              </button>
            </>
          ) : (
            <div className="grid grid-cols-2">
              <DrivePicker
                pick={async (f) => {
                  setTool(null);
                  const fid = await drawings.addFile(f);
                  if (fid && !e.isDestroyed) embed("fileEmbed", fid);
                }}
              />
              {COMMANDS.map((cmd) => (
                <button
                  className="choice"
                  key={cmd.title}
                  onClick={() => {
                    setTool(null);
                    const pos = e.state.selection.from;
                    cmd.run(e, { from: pos, to: pos });
                  }}
                >
                  {cmd.title}
                </button>
              ))}
              <button className="choice" onClick={() => choose("image/*")}>
                Image
              </button>
              <button className="choice" onClick={() => choose("*/*")}>
                File
              </button>
              {(["Drawing", "Web link", "Link to page"] as const).map((t) => (
                <button key={t} className="choice" onClick={() => setTool(t)}>
                  {t}
                </button>
              ))}
              <button className="choice font-medium" onClick={() => setStickers(true)}>
                ✦ Sticker
              </button>
            </div>
          )}
          {!stickers && <p className="border-t border-hair p-3 text-xs text-muted">Type / for blocks or [[ to link another page.</p>}
        </Dialog>
      )}
      {tool === "Web link" && <WebLink editor={e} close={close} />}
      {(tool === "Link to page" || tool === "Drawing") && (
        <Picker
          title={tool}
          drawings={drawings}
          self={id}
          close={close}
          pick={(page, label) => {
            if (tool === "Drawing") embed("drawing", page);
            else {
              setTool(null);
              e.chain()
                .focus()
                .insertContent([{ type: "pageLink", attrs: { id: page, label } }, { type: "text", text: " " }])
                .run();
            }
          }}
        />
      )}
    </>
  );
}

function Picker({
  title,
  drawings,
  self,
  pick,
  close,
}: {
  title: string;
  drawings: EditorDrawings;
  self: string;
  pick: (id: string, label: string) => void;
  close: () => void;
}) {
  const [query, setQuery] = useState("");
  const drawing = title === "Drawing";
  const pages = [...drawings.pages.values()].filter(
    (p) => p.id !== self && (!drawing || p.data.kind === "canvas") && p.data.title.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <Dialog title={title} close={close}>
      <div className="px-4 py-2">
        <input data-focus aria-label="Find a page" placeholder="Find a page…" value={query} onChange={(ev) => setQuery(ev.target.value)} />
      </div>
      <button
        className="choice font-semibold"
        onClick={() => pick(drawing ? drawings.create() : drawings.createPage(query.trim() || "Untitled"), query.trim() || "Untitled")}
      >
        {drawing ? "+ New drawing" : query.trim() ? "+ Create “" + query.trim() + "”" : "+ New page"}
      </button>
      {pages.map((p) => (
        <button key={p.id} className="choice" onClick={() => pick(p.id, p.data.title || "Untitled")}>
          {p.data.title || "Untitled"}
        </button>
      ))}
    </Dialog>
  );
}

function WebLink({ editor: e, close }: { editor: Editor; close: () => void }) {
  const [url, setUrl] = useState<string>(e.getAttributes("link").href ?? "");
  const [copied, setCopied] = useState("");
  const href = url.trim();
  const valid = URL.canParse(href) && ["http:", "https:", "mailto:"].includes(new URL(href).protocol);
  return (
    <Dialog title="Web link" close={close}>
      <form
        className="space-y-4 p-4"
        onSubmit={(ev) => {
          ev.preventDefault();
          if (!valid) return;
          const chain = e.chain().focus();
          if (e.state.selection.empty && !e.isActive("link"))
            chain.insertContent({ type: "text", text: href, marks: [{ type: "link", attrs: { href } }] }).run();
          else chain.extendMarkRange("link").setLink({ href }).run();
          e.commands.setTextSelection(e.state.selection.to);
          close();
        }}
      >
        <label>
          Link address
          <input
            data-focus
            placeholder="https://…"
            value={url}
            onChange={(ev) => {
              setUrl(ev.target.value);
              setCopied("");
            }}
          />
        </label>
        {href && !valid && <p role="alert">Use https://, http:// or mailto:</p>}
        <div className="flex flex-wrap gap-2">
          {valid && (
            <>
              <a className="action" href={href} target="_blank" rel="noopener noreferrer">
                Open
              </a>
              <button
                type="button"
                className="action"
                onClick={() =>
                  navigator.clipboard.writeText(href).then(
                    () => setCopied("Copied"),
                    () => setCopied("Copy unavailable"),
                  )
                }
              >
                {copied || "Copy"}
              </button>
            </>
          )}
          {e.isActive("link") && (
            <button
              type="button"
              className="action"
              onClick={() => {
                e.chain().focus().extendMarkRange("link").unsetLink().run();
                close();
              }}
            >
              Remove link
            </button>
          )}
          <button className="action primary ml-auto" disabled={!valid}>
            Save link
          </button>
        </div>
      </form>
    </Dialog>
  );
}
