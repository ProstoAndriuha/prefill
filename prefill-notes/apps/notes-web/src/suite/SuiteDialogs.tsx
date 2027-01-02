import { useEffect, useRef, useState } from "react";
import { Modal } from "./Modal";
import { formatBytes } from "../format";
import { appLabel, itemBytes, kindOf } from "./bits";
import type { Item } from "./storage";

export function PromptDialog({ title, initial, confirmLabel, onDone }: { title: string; initial: string; confirmLabel: string; onDone: (value: string | null) => void }) {
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  return (
    <Modal close={() => onDone(null)}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim()) onDone(value.trim());
        }}
      >
        <h2>{title}</h2>
        <input
          ref={ref}
          aria-label={title}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              onDone(null);
            }
          }}
        />
        <div className="dialog-actions">
          <button type="button" onClick={() => onDone(null)}>
            Cancel
          </button>
          <button type="submit" className="solid" disabled={!value.trim()}>
            {confirmLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
}
export function ConfirmDialog({ message: text, confirmLabel, onDone }: { message: string; confirmLabel: string; onDone: (ok: boolean) => void }) {
  return (
    <Modal close={() => onDone(false)}>
      <h2>Are you sure?</h2>
      <p style={{ whiteSpace: "pre-line", overflowWrap: "anywhere" }}>{text}</p>
      <div className="dialog-actions">
        <button type="button" onClick={() => onDone(false)}>
          Cancel
        </button>
        <button type="button" className="solid danger" onClick={() => onDone(true)}>
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

/** Storage meter dialog: what uses the space, by app and by file type. */
export function StorageBreakdown({ items, used, limit, onPlan, onClose }: { items: Item[]; used: number; limit: number; onPlan: () => void; onClose: () => void }) {
  const live = items.filter((i) => !i.data.driveTrash);
  const byApp = new Map<string, number>();
  const byKind = new Map<string, number>();
  let total = 0;
  for (const i of live) {
    const b = itemBytes(i);
    if (!b) continue;
    total += b;
    const a = i.data.type === "docs" ? "docs" : i.data.type === "sheets" ? "sheets" : i.source;
    byApp.set(a, (byApp.get(a) ?? 0) + b);
    const k = i.data.type === "docs" ? "Documents" : i.data.type === "sheets" ? "Spreadsheets" : kindOf(i) === "image" ? "Images" : kindOf(i) === "pdf" ? "PDFs" : kindOf(i) === "csv" || kindOf(i) === "markdown" ? "Tables & text" : "Other files";
    byKind.set(k, (byKind.get(k) ?? 0) + b);
  }
  const pct = (n: number) => (limit ? Math.min(100, (n / limit) * 100) : 0);
  const rows = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1]).filter(([, v]) => v > 0);
  return (
    <div className="storage-dialog">
      <h2 id="storage-title">Account storage</h2>
      <p className="storage-total">
        <b>{formatBytes(used)}</b> of {formatBytes(limit)} used across every prefill app
      </p>
      <div className="storage-meter" aria-hidden>
        {Array.from({ length: 30 }, (_, i) => (
          <i key={i} className={i < Math.max(used > 0 ? 1 : 0, Math.round((used / limit) * 30)) ? "on" : ""} />
        ))}
      </div>
      <div className="storage-cols">
        <section>
          <h3>By app</h3>
          {rows(byApp).map(([name, n]) => (
            <div key={name} className="storage-row">
              <span>{appLabel(name)}</span>
              <span className="storage-bar"><i style={{ width: `${Math.max(2, pct(n))}%` }} /></span>
              <b>{formatBytes(n)}</b>
            </div>
          ))}
          {!rows(byApp).length && <p className="preview-note">Nothing stored yet.</p>}
        </section>
        <section>
          <h3>By type</h3>
          {rows(byKind).map(([name, n]) => (
            <div key={name} className="storage-row">
              <span>{name}</span>
              <span className="storage-bar"><i style={{ width: `${Math.max(2, pct(n))}%` }} /></span>
              <b>{formatBytes(n)}</b>
            </div>
          ))}
          {!rows(byKind).length && <p className="preview-note">Nothing stored yet.</p>}
        </section>
      </div>
      <p className="preview-note">Sizes are approximate: documents and sheets are measured after decryption in this browser; small records are rounded to zero.</p>
      <div className="dialog-actions storage-actions">
        <button type="button" className="solid" onClick={() => (onClose(), onPlan())}>
          Plan &amp; storage settings
        </button>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}
