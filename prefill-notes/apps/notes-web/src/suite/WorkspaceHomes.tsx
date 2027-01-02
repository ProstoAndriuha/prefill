import { useMemo } from "react";
import { BrowserIcon, BrowserFileIcon } from "./BrowserIcons";
import { DOC_TEMPLATES, SHEET_TEMPLATES, type DocTemplate, type SheetTemplate } from "./templates";
import { docText, docWords, excerpt, fmtWhen, MiniSheet, SheetThumb } from "./bits";
import type { Item } from "./storage";
import { parseCSV } from "./grid";

export function DocsHome({ docs, onOpen, onCreate, onTemplate }: { docs: Item[]; onOpen: (item: Item) => void; onCreate: () => void; onTemplate: (t: DocTemplate) => void }) {
  const recent = [...docs].sort((a, b) => (b.data.updated ?? b.data.created) - (a.data.updated ?? a.data.created)).slice(0, 3);
  return (
    <div className="app-home">
      <section aria-labelledby="docs-recent">
        <div className="home-row-head">
          <h2 id="docs-recent">Recent documents</h2>
        </div>
        {recent.length === 0 ? (
          <p className="home-empty">No documents yet. Start from a blank page or choose a template.</p>
        ) : (
          <div className="recent-cards">
            {recent.map((i) => {
              const text = docText(i.data);
              return (
                <button key={i.id} type="button" className="recent-card" onClick={() => onOpen(i)}>
                  <span className="recent-card-top">
                    <BrowserFileIcon kind="docs" />
                    <strong className="truncate">{i.data.name}</strong>
                  </span>
                  <span className="recent-doc-page" aria-hidden>
                    <b>{i.data.name}</b>
                    {excerpt(text, 150) || "An empty page, ready when you are."}
                  </span>
                  <span className="recent-card-meta">
                    <span>{docWords(i.data)} words</span>
                    <span>{fmtWhen(i.data.updated ?? i.data.created)}</span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>
      <section aria-labelledby="docs-templates">
        <div className="home-row-head">
          <h2 id="docs-templates">Start a new document</h2>
          <span className="template-label">Template gallery</span>
        </div>
        <div className="template-grid">
          <button type="button" className="template-card blank-template" onClick={onCreate}>
            <span className="template-blank" aria-hidden="true"><BrowserIcon name="plus" /></span>
            <strong>Blank document</strong>
          </button>
          {DOC_TEMPLATES.map((t) => (
            <button key={t.id} type="button" className="template-card" onClick={() => onTemplate(t)}>
              <TemplatePreview t={t} />
              <strong>{t.name}</strong>
              <span>{t.blurb}</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

/** A miniature page that mirrors the template's real layout: title, headings, tables, lists. */
function TemplatePreview({ t }: { t: DocTemplate }) {
  const widths = [100, 88, 72, 94, 64, 82, 58];
  return (
    <span className={`template-doc template-doc--${t.id}`} aria-hidden>
      {t.preview.map((b, i) => {
        if (b.k === "title") return <b key={i} className="td-title">{b.t}</b>;
        if (b.k === "meta") return <span key={i} className="td-meta">{Array.from({ length: b.n }, (_, j) => <i key={j} />)}</span>;
        if (b.k === "head") return <em key={i} className="td-head">{b.t}</em>;
        if (b.k === "para") return <span key={i} className="td-para">{Array.from({ length: b.n }, (_, j) => <i key={j} style={{ width: `${widths[(i + j) % widths.length]}%` }} />)}</span>;
        if (b.k === "list")
          return (
            <span key={i} className={`td-list${b.check ? " td-list--check" : ""}`}>
              {Array.from({ length: b.n }, (_, j) => (
                <span key={j}>
                  <u />
                  <i style={{ width: `${[78, 64, 86, 58][j % 4]}%` }} />
                </span>
              ))}
            </span>
          );
        if (b.k === "table")
          return (
            <span key={i} className="td-table" style={{ gridTemplateColumns: `repeat(${b.c}, minmax(0, 1fr))` }}>
              {Array.from({ length: b.c * b.r }, (_, j) => (
                <i key={j} data-head={j < b.c ? "true" : undefined} />
              ))}
            </span>
          );
        if (b.k === "sign") return <span key={i} className="td-sign" />;
        return <span key={i} className="td-gap" />;
      })}
    </span>
  );
}

export function SheetsHome({ sheets, onOpen, onCreate, onTemplate }: { sheets: Item[]; onOpen: (item: Item) => void; onCreate: () => void; onTemplate: (t: SheetTemplate) => void }) {
  const recent = [...sheets].sort((a, b) => (b.data.updated ?? b.data.created) - (a.data.updated ?? a.data.created)).slice(0, 3);
  const previews = useMemo(() => SHEET_TEMPLATES.map((t) => ({ t, rows: parseCSV(t.csv).slice(0, 5).map((r) => r.slice(0, 4)) })), []);
  return (
    <div className="app-home">
      <section aria-labelledby="sheets-recent">
        <div className="home-row-head">
          <h2 id="sheets-recent">Recent spreadsheets</h2>
        </div>
        {recent.length === 0 ? (
          <p className="home-empty">No spreadsheets yet. Start blank or choose a template.</p>
        ) : (
          <div className="recent-cards">
            {recent.map((i) => (
              <button key={i.id} type="button" className="recent-card" onClick={() => onOpen(i)}>
                <span className="recent-card-top">
                  <BrowserFileIcon kind="sheets" />
                  <strong className="truncate">{i.data.name}</strong>
                </span>
                <span className="recent-sheet-page">
                  <SheetThumb data={i.data} version={i.version} />
                </span>
                <span className="recent-card-meta">
                  <span>Spreadsheet</span>
                  <span>{fmtWhen(i.data.updated ?? i.data.created)}</span>
                </span>
              </button>
            ))}
          </div>
        )}
      </section>
      <section aria-labelledby="sheets-templates">
        <div className="home-row-head">
          <h2 id="sheets-templates">Start a new spreadsheet</h2>
          <span className="template-label">Template gallery</span>
        </div>
        <div className="template-grid">
          <button type="button" className="template-card blank-template" onClick={onCreate}>
            <span className="template-blank" aria-hidden="true"><BrowserIcon name="plus" /></span>
            <strong>Blank spreadsheet</strong>
          </button>
          {previews.map(({ t, rows }) => (
            <button key={t.id} type="button" className="template-card" onClick={() => onTemplate(t)}>
              <span className="template-sheet" aria-hidden>
                <MiniSheet rows={rows} maxCols={4} maxRows={4} />
              </span>
              <strong>{t.name}</strong>
              <span>{t.blurb}</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
