import { useEffect, useMemo, useRef, useState } from "react";
import { appLabel, fmtWhen } from "./bits";
import type { Item } from "./storage";

export type PaletteCommand = { id: string; label: string; hint?: string; run: () => void };

/** The suite's command palette: search every unlocked item and run quick actions across the six apps. */
export function SuitePalette({ items, commands, onOpenItem, onClose }: { items: Item[]; commands: PaletteCommand[]; onOpenItem: (item: Item) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  type Row = { key: string; kind: "item" | "cmd"; label: string; sub: string; run: () => void };
  const rows = useMemo<Row[]>(() => {
    const needle = q.trim().toLowerCase();
    const cmds: Row[] = commands
      .filter((c) => !needle || c.label.toLowerCase().includes(needle) || (c.hint ?? "").toLowerCase().includes(needle))
      .slice(0, needle ? 5 : 20)
      .map((c) => ({ key: "c:" + c.id, kind: "cmd", label: c.label, sub: c.hint ?? "Command", run: c.run }));
    const files: Row[] = [...items]
      .sort((a, b) => (b.data.updated ?? b.data.created) - (a.data.updated ?? a.data.created))
      .filter((i) => !needle || i.data.name.toLowerCase().includes(needle))
      .slice(0, needle ? 9 : 5)
      .map((i) => ({
        key: "i:" + i.id,
        kind: "item",
        label: i.data.name || "Untitled",
        sub: `${i.data.type === "docs" ? "Docs" : i.data.type === "sheets" ? "Sheets" : i.data.type === "folder" ? "Folder" : appLabel(i.source)} · ${fmtWhen(i.data.updated ?? i.data.created)}`,
        run: () => onOpenItem(i),
      }));
    return needle ? [...files, ...cmds] : [...cmds, ...files];
  }, [q, items, commands, onOpenItem]);
  useEffect(() => {
    setAt(0);
  }, [q]);
  useEffect(() => {
    const el = list.current?.querySelector('[aria-selected="true"]');
    if (el) el.scrollIntoView({ block: "nearest" });
  }, [at]);
  const choose = (row: Row | undefined) => {
    if (!row) return;
    onClose();
    row.run();
  };
  return (
    <div className="palette-overlay" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette-box" role="dialog" aria-modal="true" aria-label="Command palette">
        <div className="palette-input-row">
          <span aria-hidden>⌕</span>
          <input
            autoFocus
            role="combobox"
            aria-expanded="true"
            aria-controls="suite-palette-list"
            aria-label="Search everything or run a command"
            placeholder="Search everything or run a command…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                if (rows.length) setAt((a) => (a + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length);
              } else if (e.key === "Enter") {
                e.preventDefault();
                choose(rows[at]);
              }
            }}
          />
          <button type="button" aria-label="Close command palette" onClick={onClose}>
            Esc
          </button>
        </div>
        <div ref={list} id="suite-palette-list" role="listbox" aria-label="Results" className="palette-list">
          {rows.map((r, i) => (
            <div key={r.key}>
              {i === 0 && <div className="palette-group">{r.kind === "item" ? "Files" : "Quick actions"}</div>}
              {i > 0 && rows[i - 1].kind !== r.kind && <div className="palette-group">{r.kind === "item" ? "Files" : "Quick actions"}</div>}
              <button type="button" role="option" aria-selected={i === at} onPointerMove={() => setAt(i)} onClick={() => choose(r)} className={i === at ? "on" : ""}>
                <span className="palette-label">{r.kind === "cmd" ? "＋" : "▤"} {r.label}</span>
                <span className="palette-sub">{r.sub}</span>
              </button>
            </div>
          ))}
          {!rows.length && <p className="palette-empty">No matches in your unlocked items.</p>}
        </div>
        <div className="palette-foot">↑↓ move · Enter open · Esc close · searches only unlocked content in this browser</div>
      </div>
    </div>
  );
}
