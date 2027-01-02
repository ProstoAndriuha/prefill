import { useState } from "react";
import type { EditorDrawings } from "./Editor";
import { Dialog } from "./Dialog";

export function Picker({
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
