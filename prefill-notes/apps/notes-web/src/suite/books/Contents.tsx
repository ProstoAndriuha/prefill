import { useEffect, useState, useRef } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { Source } from "./Page";
import { filterOutlineEntries, filterPageLabels, normalizeContentsQuery } from "./contents-filter";
function Thumbnail({ pdf, n }: { pdf: PDFDocumentProxy; n: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = ref.current!;
    let disposed = false,
      stop = () => {};
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) {
          stop();
          el.width = 0;
          return;
        }
        let visible = true;
        stop = () => {
          visible = false;
        };
        void pdf
          .getPage(n + 1)
          .then((p) => {
            if (disposed || !visible) return;
            const viewport = p.getViewport({
              scale: Math.min(144 / p.getViewport({ scale: 1 }).width, 210 / p.getViewport({ scale: 1 }).height),
            });
            el.width = viewport.width;
            el.height = viewport.height;
            const job = p.render({ canvas: el, viewport });
            stop = () => job.cancel();
            return job.promise;
          })
          .catch(() => {});
      },
      { rootMargin: "120px" },
    );
    observer.observe(el);
    return () => {
      disposed = true;
      stop();
      observer.disconnect();
    };
  }, [pdf, n]);
  return <canvas ref={ref} aria-hidden />;
}
export function Contents({ source, page, jump }: { source: Source; page: number; jump: (n: number) => void }) {
  const [outline, set] = useState<{ title: string; level: number; page: number }[]>([]),
    [pages, show] = useState(true),
    [query, setQuery] = useState("");
  const { pdf, labels } = source;
  const filteredPages = filterPageLabels(labels, query);
  const filteredOutline = filterOutlineEntries(outline, query);
  const hasQuery = normalizeContentsQuery(query).length > 0;
  useEffect(() => {
    if (!pdf) return;
    let closed = false;
    const rows: typeof outline = [];
    async function visit(nodes: Awaited<ReturnType<PDFDocumentProxy["getOutline"]>>, level: number) {
      for (const node of nodes ?? []) {
        if (closed) return;
        const dest = typeof node.dest === "string" ? await pdf!.getDestination(node.dest) : node.dest;
        if (dest?.length) {
          const page = typeof dest[0] === "number" ? dest[0] : await pdf!.getPageIndex(dest[0]);
          rows.push({ title: node.title, level, page });
        }
        if (node.items.length) await visit(node.items, level + 1);
      }
    }
    void pdf
      .getOutline()
      .then((nodes) => visit(nodes, 0))
      .then(() => {
        if (!closed) set(rows);
      })
      .catch(() => {});
    return () => {
      closed = true;
    };
  }, [pdf]);
  return (
    <div className="bk-contents">
      <div className="bk-line">
        <input
          type="search"
          aria-label="Search contents"
          placeholder="Search contents…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {query && (
          <button type="button" onClick={() => setQuery("")}>
            Clear
          </button>
        )}
      </div>
      {!!outline.length && <button onClick={() => show(!pages)}>{pages ? "Show outline" : "Show pages"}</button>}
      {pages ? (
        filteredPages.length ? (
          filteredPages.map(({ label, page: n }) => (
            <button key={n} aria-current={n === page ? "page" : undefined} onClick={() => jump(n)}>
              {pdf && <Thumbnail pdf={pdf} n={n} />}
              {label}
            </button>
          ))
        ) : hasQuery ? (
          <p>No matching sections.</p>
        ) : null
      ) : filteredOutline.length ? (
        filteredOutline.map((r) => (
          <button key={r.index} style={{ paddingLeft: 12 + 12 * r.level }} onClick={() => jump(r.page)}>
            {r.title}
          </button>
        ))
      ) : hasQuery ? (
        <p>No matching sections.</p>
      ) : null}
    </div>
  );
}
