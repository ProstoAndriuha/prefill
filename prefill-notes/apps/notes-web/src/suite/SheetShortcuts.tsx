import { useEffect, useMemo, useRef, useState } from "react";



import { shortcutCatalog } from "./sheets-shortcuts";

export function ShortcutsModal({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const catalog = useMemo(() => shortcutCatalog(), []);

  useEffect(() => {
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return catalog;
    return catalog.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.keys.join(" ").toLowerCase().includes(q),
    );
  }, [catalog, query]);

  const groups = useMemo(() => {
    const map = new Map<string, typeof filtered>();
    for (const item of filtered) {
      map.set(item.category, [...(map.get(item.category) ?? []), item]);
    }
    return Array.from(map.entries());
  }, [filtered]);

  return (
    <div className="sheet-modal-backdrop" onClick={onClose}>
      <div className="sheet-modal sheet-shortcuts-modal" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-pop-head">
          <strong>Keyboard shortcuts</strong>
          <button type="button" className="sheet-pop-x" aria-label="Close" onClick={onClose}>×</button>
        </div>
        <input
          ref={inputRef}
          type="search"
          className="sheet-shortcuts-search"
          placeholder="Search shortcuts (e.g. table, bold, fill, currency)…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="sheet-shortcuts-body">
          {groups.length === 0 ? (
            <p className="text-[12.5px] text-muted">No matching shortcuts.</p>
          ) : (
            groups.map(([category, items]) => (
              <section key={category} className="sheet-shortcuts-group">
                <h4>{category}</h4>
                <ul>
                  {items.map((item) => (
                    <li key={item.id}>
                      <span>{item.label}</span>
                      <span className="sheet-kbd-seq">
                        {item.keys.map((k, idx) => (
                          <kbd key={idx}>{k}</kbd>
                        ))}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
