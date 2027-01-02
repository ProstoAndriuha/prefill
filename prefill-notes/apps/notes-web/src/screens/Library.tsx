import { noteRow, pageRow, pulseAfterMove, pulseReadingElement } from "../reading-motion";
import { ChevronDown } from "../../../../../prefill-web/src/shared/ChevronDown";
import { useState } from "react";
import type { useNotes } from "../notes/store";
import { pathOf } from "../notes/tree";
import { Dialog } from "./Dialog";

export type Panel = "New" | "Starred" | "Recently opened" | "Trash" | "Open pages";
export type LibraryView = Panel | { kind: "trash"; ids: string[]; name: string } | { kind: "manage"; id: string };
const templates = [
  ["Checklist", "- [ ] First item\n- [ ] Next item"],
  ["Meeting notes", "## Attendees\n\n## Discussion\n\n## Decisions\n\n## Next steps\n\n- [ ] Follow up"],
  ["Brainstorm", "## Question\n\n## Ideas\n\n- First idea\n\n## What to try"],
  ["Project plan", "## Goal\n\n## Milestones\n\n- [ ] First milestone\n\n## Open questions"],
  ["Reading notes", "## Source\n\n## Key ideas\n\n## Favorite passages\n\n## Reflections"],
];
export function Library({
  view,
  notes,
  close,
  open,
  recent,
  tabs,
  importFiles,
  folder,
  trashed,
  show,
}: {
  view: LibraryView;
  notes: ReturnType<typeof useNotes>;
  close: () => void;
  open: (id: string) => void;
  recent: string[];
  tabs: string[];
  importFiles: (dest: string) => void;
  folder: () => void;
  trashed: (id: string) => void;
  show: (v: LibraryView) => void;
}) {
  const [purging, setPurging] = useState("");
  const [dest, setDest] = useState("");
  const p = typeof view === "object" && view.kind === "manage" ? notes.pages.find((p) => p.id === view.id) : undefined;
  const [title, setTitle] = useState(p?.data.title ?? "");
  const [target, setTarget] = useState(p?.data.notebook ?? "");
  const pick = (id: string) => {
    close();
    open(id);
  };
  const paths = notes.notebooks.map((f) => (
    <option key={f.id} value={f.id}>
      {pathOf(notes.notebooks, f.id)
        .map((x) => x.data.name)
        .join(" / ")}
    </option>
  ));
  const ordered = (ids: string[]) => ids.flatMap((id) => notes.pages.filter((p) => p.id === id));
  const pages = view === "Starred" ? notes.pages.filter((p) => p.data.starred) : ordered(view === "Open pages" ? tabs : recent);
  const confirm = typeof view === "object" && view.kind === "trash" ? view : null;
  return (
    <Dialog title={typeof view === "string" ? view : confirm ? "Move to trash?" : "Page options"} close={close}>
      {view === "New" ? (
        <>
          <label className="block p-4">
            Create in
            <span className="reading-select"><select value={dest} onChange={(e) => setDest(e.target.value)}>
              <option value="">Top level</option>
              {paths}
            </select><ChevronDown /></span>
          </label>
          <button className="choice" onClick={() => pick(notes.createPage(dest))}>
            Blank note
          </button>
          <button className="choice" onClick={() => pick(notes.createCanvas(dest, "Untitled drawing"))}>
            New drawing
          </button>
          <button
            className="choice"
            onClick={() => {
              close();
              folder();
            }}
          >
            New top-level folder
          </button>
          <button
            className="choice"
            onClick={() => {
              close();
              importFiles(dest);
            }}
          >
            Import PDF or text file
          </button>
          <h3 className="border-t border-hair px-4 pt-3 text-xs text-muted">Templates</h3>
          {templates.map(([name, body]) => (
            <button key={name} className="choice" onClick={() => pick(notes.createPage(dest, name, body))}>
              {name}
            </button>
          ))}
        </>
      ) : confirm ? (
        <div className="space-y-4 p-4">
          <p className="break-words">
            “{confirm.name}” {confirm.ids.length > 1 ? `and ${confirm.ids.length - 1} items inside it ` : ""}will stay in Trash for 30 days.
          </p>
          <div className="flex justify-end gap-2">
            <button className="action" onClick={close}>
              Cancel
            </button>
            <button
              className="action primary"
              onClick={() => {
                const selector = [...confirm.ids].reverse().map(noteRow).find((row) => document.querySelector(row));
                if (selector) pulseReadingElement(selector, "trash");
                trashed(notes.moveToTrash(confirm.ids, confirm.name));
                close();
              }}
            >
              Move to trash
            </button>
          </div>
        </div>
      ) : view === "Trash" ? (
        <>
          <p className="border-b border-hair p-4 text-muted">
            {notes.trash.length ? "Items and their attachments count toward storage. Items expire after 30 days." : "Trash is empty."}
          </p>
          {notes.trash.map((g) => (
            <div key={g.id} className="space-y-2 border-b border-hair p-4">
              <strong className="block break-words">{g.name}</strong>
              <p className="text-xs text-muted">
                {g.ids.length} {g.ids.length === 1 ? "item" : "items"} · Moved {new Date(g.at).toLocaleDateString()}
              </p>
              {purging === g.id ? (
                <>
                  <p>This permanently deletes the selected items. You can’t undo it.</p>
                  <button className="action" onClick={() => setPurging("")}>
                    Cancel
                  </button>{" "}
                  <button
                    className="action primary"
                    onClick={() => {
                      setPurging("");
                      void notes.purge(g.id);
                    }}
                  >
                    Delete forever
                  </button>
                </>
              ) : (
                <>
                  <button className="action" onClick={() => notes.restore(g.id)}>
                    Restore
                  </button>{" "}
                  <button className="action" onClick={() => setPurging(g.id)}>
                    Delete permanently
                  </button>
                </>
              )}
            </div>
          ))}
        </>
      ) : p ? (
        <>
          <form
            className="grid gap-3 border-b border-hair p-4"
            onSubmit={(e) => {
              e.preventDefault();
              notes.editPage(p.id, { title: title.trim(), notebook: target });
              close();
            }}
          >
            <label>
              Page name
              <input value={title} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <label>
              Move to
              <span className="reading-select"><select value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="">Top level</option>
                {paths}
              </select><ChevronDown /></span>
            </label>
            <button className="action primary">Save changes</button>
          </form>
          <button
            className="choice"
            onClick={() => {
              pulseReadingElement(pageRow(p.id), "star");
              notes.star(p.id);
              close();
            }}
          >
            {p.data.starred ? "Remove from starred" : "Star page"}
          </button>
          <button
            className="choice"
            onClick={() => {
              const id = notes.duplicatePage(p.id);
              if (id) { pulseAfterMove(pageRow(id), "duplicate"); pick(id); }
            }}
          >
            Duplicate
          </button>
          <button className="choice" onClick={() => show({ kind: "trash", name: p.data.title || "Untitled", ids: [p.id] })}>
            Move to trash
          </button>
        </>
      ) : (
        <>
          {!pages.length && (
            <p className="p-4 text-muted">{view === "Starred" ? "Choose Star page from a page’s ••• menu to keep it here." : "Open a page to see it here."}</p>
          )}
          {pages.map((p) => (
            <button className="choice" key={p.id} onClick={() => pick(p.id)}>
              <span className="min-w-0 truncate">{p.data.title || "Untitled"}</span>
              <span className="ml-auto truncate text-xs text-muted">
                {pathOf(notes.notebooks, p.data.notebook)
                  .map((x) => x.data.name)
                  .join(" / ")}
              </span>
            </button>
          ))}
        </>
      )}
    </Dialog>
  );
}
