import { useEffect, useMemo, useState } from "react";
import { isSummaryRow } from "./sheet-ui";
import { Model } from "@ironcalc/wasm-xlsx";
import { motionElement } from "./product-motion";
import { ChevronIcon } from "./bits";
import { sheetValues } from "./workbook";
import { col } from "./grid";
export function MobileRecords({ model, tick, onChanged }: { model: Model; tick: number; onChanged: () => void }) {
  const sheet = model.getSelectedSheet();
  const values = useMemo(() => sheetValues(model, sheet), [model, sheet, tick]);
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  let rowsN = 1,
    colsN = 1;
  for (const k in values) {
    const m = /^([A-Z]+)(\d+)$/.exec(k);
    if (!m) continue;
    let c = 0;
    for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64;
    rowsN = Math.max(rowsN, Number(m[2]));
    colsN = Math.max(colsN, c);
  }
  const cell = (r: number, c: number) => values[col(c - 1) + r] ?? "";
  const headers = Array.from({ length: colsN }, (_, c) => cell(1, c + 1));
  const records: number[] = [];
  const summaryRows: number[] = [];
  for (let r = 2; r <= rowsN; r++)
    if (Array.from({ length: colsN }, (_, c) => cell(r, c + 1)).some((v) => v !== "")) (isSummaryRow(r, cell, colsN) ? summaryRows : records).push(r);
  const startEdit = (r: number) => {
    const d: Record<string, string> = {};
    for (let c = 1; c <= colsN; c++) d[col(c - 1)] = r <= rowsN ? cell(r, c) : "";
    setDraft(d);
    setEditing(r);
  };
  const save = (r: number) => {
    for (let c = 1; c <= colsN; c++) {
      const next = draft[col(c - 1)] ?? "";
      if (next !== cell(r, c)) model.setUserInput(sheet, r, c, next);
    }
    setEditing(null);
    onChanged();
  };
  const addRow = () => {
    const r = Math.max(2, rowsN + 1);
    startEdit(r);
  };
  if (colsN < 2) return <div className="mobile-records"><p className="preview-note p-4">Add a header row and some data to see record cards.</p></div>;
  return (
    <div className="mobile-records">
      <div className="mobile-records-head">
        <span className="font-mono text-[11.5px] text-muted">{records.length} records · {model.getWorksheetsProperties()[sheet]?.name}</span>
        <button type="button" className="solid h-8 px-3 text-[12.5px]" onClick={addRow}>
          ＋ Add record
        </button>
      </div>
      {editing !== null && !records.includes(editing) && (
        <div className="record-card record-card-new">
          <div className="record-card-head"><strong>New record</strong><span className="font-mono text-[11px] text-muted">row {editing}</span></div>
          <div className="record-fields">
            {headers.map((h, i) => (
              <label key={i}>
                <span>{h || col(i)}</span>
                <input value={draft[col(i)] ?? ""} onChange={(e) => setDraft({ ...draft, [col(i)]: e.target.value })} placeholder={h || col(i)} />
              </label>
            ))}
          </div>
          <div className="record-card-actions">
            <button type="button" className="h-9 border border-ink px-3" onClick={() => setEditing(null)}>Cancel</button>
            <button type="button" className="solid h-9 px-4" onClick={() => save(editing)}>Save record</button>
          </div>
        </div>
      )}
      {records.map((r) => {
        const title = cell(r, 1) || `Row ${r}`;
        const isEditing = editing === r;
        return (
          <div key={r} className="record-card">
            <div className="record-card-head">
              <strong className="truncate">{title}</strong>
              <span className="font-mono text-[11px] text-muted">row {r}</span>
            </div>
            {isEditing ? (
              <>
                <div className="record-fields">
                  {headers.map((h, i) => (
                    <label key={i}>
                      <span>{h || col(i)}</span>
                      <input value={draft[col(i)] ?? ""} onChange={(e) => setDraft({ ...draft, [col(i)]: e.target.value })} />
                    </label>
                  ))}
                </div>
                <div className="record-card-actions">
                  <button type="button" className="h-9 border border-ink px-3" onClick={() => setEditing(null)}>Cancel</button>
                  <button type="button" className="solid h-9 px-4" onClick={() => save(r)}>Save</button>
                </div>
              </>
            ) : (
              <>
                <dl className="record-pairs">
                  {headers.slice(1).map((h, i) => (
                    <div key={i}>
                      <dt>{h || col(i + 1)}</dt>
                      <dd>{cell(r, i + 2) || "—"}</dd>
                    </div>
                  ))}
                </dl>
                <button type="button" className="record-edit" onClick={() => startEdit(r)}>Edit record</button>
              </>
            )}
          </div>
        );
      })}
      {summaryRows.length > 0 && (
        <section className="record-summary" aria-label="Summary rows">
          <h3 className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-muted">Summary</h3>
          {summaryRows.map((r) => (
            <div key={r} className="record-summary-row">
              <strong>{cell(r, 1) || "Total"}</strong>
              <dl>
                {headers.slice(1).map((h, i) =>
                  cell(r, i + 2) !== "" ? (
                    <div key={i}>
                      <dt>{h || col(i + 1)}</dt>
                      <dd>{cell(r, i + 2)}</dd>
                    </div>
                  ) : null,
                )}
              </dl>
            </div>
          ))}
        </section>
      )}
      {records.length === 0 && summaryRows.length === 0 && <p className="preview-note p-4">Nothing to show yet. Add a record to get started.</p>}
    </div>
  );
}

export function MobileForm({ model, tick, onChanged }: { model: Model; tick: number; onChanged: () => void }) {
  const sheet = model.getSelectedSheet();
  const values = useMemo(() => sheetValues(model, sheet), [model, sheet, tick]);
  let rowsN = 1,
    colsN = 1;
  for (const k in values) {
    const m = /^([A-Z]+)(\d+)$/.exec(k);
    if (!m) continue;
    let c = 0;
    for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64;
    rowsN = Math.max(rowsN, Number(m[2]));
    colsN = Math.max(colsN, c);
  }
  const cell = (r: number, c: number) => values[col(c - 1) + r] ?? "";
  const headers = Array.from({ length: colsN }, (_, c) => cell(1, c + 1));
  const records: number[] = [];
  for (let r = 2; r <= rowsN; r++)
    if (Array.from({ length: colsN }, (_, c) => cell(r, c + 1)).some((v) => v !== "") && !isSummaryRow(r, cell, colsN)) records.push(r);
  const [index, setIndex] = useState<number | "new">(records[0] ?? "new");
  const [form, setForm] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState("");
  useEffect(() => {
    const next: Record<string, string> = {};
    for (let c = 1; c <= colsN; c++) next[col(c - 1)] = index === "new" ? "" : cell(index, c);
    setForm(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, sheet, model]);
  const current = index === "new" ? Math.max(2, rowsN + 1) : index;
  const pos = index === "new" ? records.length : records.indexOf(index);
  const save = () => {
    for (let c = 1; c <= colsN; c++) {
      const value = form[col(c - 1)] ?? "";
      if (value !== cell(current, c)) model.setUserInput(sheet, current, c, value);
    }
    setSaved(index === "new" ? `Added as row ${current}` : `Saved row ${current}`);
    requestAnimationFrame(() => motionElement(document.querySelector(".mobile-form .record-form"), "save"));
    if (index === "new") setIndex(current);
    onChanged();
  };
  return (
    <div className="mobile-records mobile-form">
      <div className="mobile-records-head">
        <div className="flex items-center gap-1.5">
          <button type="button" className="h-8 border border-ink px-2.5" aria-label="Previous record" disabled={index === "new" ? records.length === 0 : pos <= 0} onClick={() => { const p = index === "new" ? records.length - 1 : pos - 1; if (p >= 0) setIndex(records[p]); }}>‹</button>
          <span className="font-mono text-[11.5px] text-muted">{index === "new" ? "New record" : `Record ${pos + 1} of ${records.length}`}</span>
          <button type="button" className="h-8 border border-ink px-2.5" aria-label="Next record" disabled={index === "new" ? true : pos >= records.length - 1} onClick={() => { if (index !== "new" && pos < records.length - 1) setIndex(records[pos + 1]); }}><ChevronIcon dir="right" size={12} /></button>
        </div>
        <button type="button" className="h-8 border border-ink px-2.5 text-[12.5px]" onClick={() => setIndex("new")}>＋ New</button>
      </div>
      <form
        className="record-form"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        {headers.map((h, i) => (
          <label key={i}>
            <span>{h || col(i)}</span>
            <input aria-label={h || col(i)} value={form[col(i)] ?? ""} onChange={(e) => { setSaved(""); setForm({ ...form, [col(i)]: e.target.value }); }} placeholder={h || col(i)} />
          </label>
        ))}
        <button type="submit" className="solid h-11 w-full text-[14px]">{index === "new" ? "Add record" : "Save changes"}</button>
        {saved && <p role="status" className="font-mono text-[11.5px] text-muted">{saved}</p>}
      </form>
    </div>
  );
}
