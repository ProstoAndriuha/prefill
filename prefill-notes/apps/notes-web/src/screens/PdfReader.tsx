import * as pdfjs from "pdfjs-dist";
import "pdfjs-dist/web/pdf_viewer.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fileBytes, parsePdf, serializePdf } from "../notes/files";
import type { Entry, FileRec, Page } from "../notes/types";
import { PdfPageNumber } from "./PdfPageNumber";

pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();

import { COLORS, INKS, TOOLS, type Tool, type Marks } from "./pdf-reader.model";
import { PdfPage } from "./PdfReaderPage";

/** A PDF page: read it, highlight text, draw on it, pin notes. Everything is kept in the page's encrypted body. */
export function PdfReader({ page, files, onChange }: { page: Entry<Page>; files: Map<string, Entry<FileRec>>; onChange: (patch: Partial<Pick<Page, "body">>) => void }) {
  const doc = useMemo(() => parsePdf(page.data.body), [page.data.body]);
  const rec = files.get(doc.file)?.data;
  const [pdf, setPdf] = useState<pdfjs.PDFDocumentProxy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [tool, setTool] = useState<Tool>("text");
  const [color, setColor] = useState(COLORS[0]);
  const [ink, setInk] = useState(INKS[0]);
  const [current, setCurrent] = useState(1);
  const [panel, setPanel] = useState(false);
  const [width, setWidth] = useState(800);
  const scroller = useRef<HTMLDivElement>(null);
  const bodyRef = useRef(doc);
  bodyRef.current = doc;

  // The marks are the page body; every change writes the whole thing back.
  const marks: Marks = {
    all: doc.marks,
    add: (m) => onChange({ body: serializePdf({ ...bodyRef.current, marks: [...bodyRef.current.marks, m] }) }),
    remove: (mid) => onChange({ body: serializePdf({ ...bodyRef.current, marks: bodyRef.current.marks.filter((m) => m.id !== mid) }) }),
    setNote: (mid, text) => onChange({ body: serializePdf({ ...bodyRef.current, marks: bodyRef.current.marks.map((m) => (m.id === mid && m.t === "note" ? { ...m, text } : m)) }) }),
  };

  useEffect(() => {
    if (!rec) return;
    let live = true;
    let task: pdfjs.PDFDocumentLoadingTask | null = null;
    setError(null);
    void (async () => {
      try {
        // It is only ever displayed: no scripts from the PDF run here.
        task = pdfjs.getDocument({ data: await fileBytes(doc.file, rec) });
        const loaded = await task.promise;
        if (live) setPdf(loaded);
      } catch {
        if (live) setError("This PDF couldn't be opened. It may be damaged or password-protected.");
      }
    })();
    return () => {
      live = false;
      void task?.destroy();
    };
  }, [rec]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, [pdf]);

  // Which page is in view, for the counter.
  useEffect(() => {
    const el = scroller.current;
    if (!el || !pdf) return;
    const onScroll = () => {
      const mid = el.getBoundingClientRect().top + el.clientHeight / 3;
      const pages = [...el.querySelectorAll<HTMLElement>("[data-pdf-page]")];
      const hit = pages.findIndex((p) => p.getBoundingClientRect().bottom > mid);
      setCurrent(hit < 0 ? pages.length : hit + 1);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [pdf]);

  const go = useCallback((n: number) => {
    const el = scroller.current?.querySelector<HTMLElement>(`[data-pdf-page="${n}"]`);
    el?.scrollIntoView({ block: "start" });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, [contenteditable]") || e.metaKey || e.ctrlKey || e.altKey) return;
      if (!scroller.current?.contains(document.activeElement) && document.activeElement !== document.body) return;
      const hit = TOOLS.find((x) => x.key.toLowerCase() === e.key.toLowerCase());
      if (hit) setTool(hit.tool);
      else if (e.key === "+" || e.key === "=") setZoom((z) => Math.min(3, +(z + 0.1).toFixed(2)));
      else if (e.key === "-") setZoom((z) => Math.max(0.4, +(z - 0.1).toFixed(2)));
      else if (e.key === "0") setZoom(1);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  if (!rec) return <Centered>The file for this PDF isn't here (yet). It may still be syncing.</Centered>;
  if (error) return <Centered>{error}</Centered>;
  if (!pdf) return <Centered>Opening the PDF…</Centered>;

  // The observer already reports the space left after the marks pane.
  const fit = Math.max(120, width - 48);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div role="toolbar" aria-label="PDF tools" className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-hair bg-paper px-3 py-1.5 text-[13px]">
        <div role="group" aria-label="Tool" className="flex border border-ink">
          {TOOLS.map((t) => (
            <button key={t.tool} type="button" aria-pressed={tool === t.tool} title={`${t.label} (${t.key})`} onClick={() => setTool(t.tool)} className={`px-2 py-1 font-medium ${tool === t.tool ? "bg-ink text-paper" : "hover:bg-hair"}`}>
              {t.label}
            </button>
          ))}
        </div>
        <Swatches label={tool === "pen" ? "Pen colour" : "Highlight colour"} colors={tool === "pen" ? INKS : COLORS} value={tool === "pen" ? ink : color} onPick={tool === "pen" ? setInk : setColor} />
        <span className="mx-1 hidden h-5 w-px bg-hair sm:block" />
        <label className="flex items-center gap-1 font-mono text-[12px]">
          <PdfPageNumber current={current} numPages={pdf.numPages} go={go} />
          / {pdf.numPages}
        </label>
        <div className="flex items-center gap-1 font-mono text-[12px]">
          <button type="button" aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(0.4, +(z - 0.1).toFixed(2)))} className="border border-hair px-2 py-0.5 hover:border-ink">
            −
          </button>
          <button type="button" aria-label="Reset zoom" onClick={() => setZoom(1)} className="min-w-12 border border-hair px-1 py-0.5 hover:border-ink">
            {Math.round(zoom * 100)}%
          </button>
          <button type="button" aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(3, +(z + 0.1).toFixed(2)))} className="border border-hair px-2 py-0.5 hover:border-ink">
            +
          </button>
        </div>
        <button type="button" aria-pressed={panel} onClick={() => setPanel((p) => !p)} className={`ml-auto border px-2 py-1 font-medium ${panel ? "border-ink bg-ink text-paper" : "border-hair hover:border-ink"}`}>
          Marks ({marks.all.length})
        </button>
      </div>
      <div className="relative flex min-h-0 flex-1">
        <div ref={scroller} tabIndex={-1} className="min-w-0 flex-1 overflow-auto bg-side p-6 outline-none">
          <div className="mx-auto flex w-fit flex-col gap-4">
            {Array.from({ length: pdf.numPages }, (_, i) => (
              <PdfPage key={i} pdf={pdf} n={i + 1} fit={fit} zoom={zoom} tool={tool} color={color} ink={ink} marks={marks} scroller={scroller} />
            ))}
          </div>
        </div>
        {panel && <MarksPanel marks={marks} go={go} />}
      </div>
    </div>
  );
}

const Centered = ({ children }: { children: React.ReactNode }) => <div className="grid h-full min-h-[40dvh] place-items-center p-6 text-center font-mono text-[12px] text-muted">{children}</div>;

function Swatches({ label, colors, value, onPick }: { label: string; colors: string[]; value: string; onPick: (c: string) => void }) {
  return (
    <div role="group" aria-label={label} className="flex items-center gap-1">
      {colors.map((c) => (
        <button key={c} type="button" aria-label={c} aria-pressed={value === c} onClick={() => onPick(c)} className="size-5 border" style={{ background: c, borderColor: value === c ? "var(--color-ink)" : "rgba(0,0,0,.2)", outline: value === c ? "2px solid var(--color-ink)" : undefined, outlineOffset: 1 }} />
      ))}
    </div>
  );
}

function MarksPanel({ marks, go }: { marks: Marks; go: (n: number) => void }) {
  const list = marks.all.filter((m) => m.t !== "ink").sort((a, b) => a.page - b.page);
  const inks = marks.all.filter((m) => m.t === "ink").length;
  return (
    <aside aria-label="Marks" className="max-md:absolute max-md:inset-y-0 max-md:right-0 max-md:z-10 max-md:max-w-[88%] w-[280px] shrink-0 overflow-y-auto border-l border-hair bg-paper p-3">
      <h2 className="m-0 mb-2 text-[13px] font-semibold">Highlights and notes</h2>
      {list.length === 0 && <p className="m-0 text-[13px] text-muted">Nothing yet. Pick Highlight and select some text, or Note and click the page.</p>}
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {list.map((m) => (
          <li key={m.id} className="border border-hair p-2 text-[13px]">
            <button type="button" onClick={() => go(m.page + 1)} className="mb-1 block font-mono text-[11px] text-muted hover:text-ink">
              Page {m.page + 1}
            </button>
            {m.t === "hl" ? (
              <span className="block leading-snug" style={{ background: m.color + "99" }}>
                {m.text || "(highlight)"}
              </span>
            ) : (
              <span className="block leading-snug">{m.t === "note" ? m.text || "(empty note)" : ""}</span>
            )}
            <button type="button" onClick={() => marks.remove(m.id)} className="mt-1 text-[12px] text-muted underline hover:text-ink">
              Remove
            </button>
          </li>
        ))}
      </ul>
      {inks > 0 && <p className="mt-3 mb-0 font-mono text-[11px] text-muted">{inks} pen stroke{inks === 1 ? "" : "s"} (use Erase to remove)</p>}
    </aside>
  );
}
