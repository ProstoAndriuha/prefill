import type { RequestTiming } from "./api";

type RequestMetrics = {
  start: number;
  headers?: number;
  body?: number;
  parsed?: number;
  resourceStart?: number;
  ttfb?: number;
  download?: number;
  server?: string;
};

type Selection = {
  id: string;
  start: number;
  source: "cold" | "cache" | "prefetch";
  request?: RequestMetrics;
  expected?: unknown[];
  scheduled?: boolean;
};

export type TimingRow = {
  number: number;
  source: Selection["source"];
  clickToPaint: number;
  requestStart?: number;
  headers?: number;
  body?: number;
  parsed?: number;
  ttfb?: number;
  download?: number;
  server?: string;
  events: number;
};

// Nothing is sent to a server. IDs are used only to match in-memory operations
// and are never included in the displayed results.
export class ThreadTiming {
  readonly enabled = typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("threadTiming") === "1";
  private selection?: Selection;
  private prefetches = new Map<string, RequestMetrics>();
  private number = 0;
  private publish: (row: TimingRow) => void;

  constructor(publish: (row: TimingRow) => void) {
    this.publish = publish;
  }

  select(id: string) {
    if (!this.enabled) return;
    this.selection = { id, start: performance.now(), source: "cold" };
  }

  cacheUsed(id: string, cached: boolean) {
    if (!this.enabled) return;
    const selection = this.selection;
    if (selection?.id !== id) return;
    const prefetch = this.prefetches.get(id);
    selection.source = cached ? (prefetch ? "prefetch" : "cache") : "cold";
    if (cached && prefetch) {
      selection.request = prefetch;
      this.prefetches.delete(id);
    }
  }

  async request<T>(id: string, purpose: "selection" | "prefetch", run: (mark?: RequestTiming) => Promise<T>): Promise<T> {
    if (!this.enabled) return run();
    const metrics: RequestMetrics = { start: performance.now() };
    const selection = this.selection;
    if (purpose === "selection" && selection?.id === id) selection.request = metrics;
    const result = await run(phase => { metrics[phase] = performance.now(); });
    const path = `/code/api/threads/${encodeURIComponent(id)}/events`;
    const resources = performance.getEntriesByType("resource").filter(entry => {
      const url = new URL(entry.name, window.location.origin);
      return url.origin === window.location.origin && url.pathname === path && !url.searchParams.has("before_seq");
    }) as PerformanceResourceTiming[];
    const resource = resources.filter(entry => entry.startTime >= metrics.start - 1)
      .sort((a, b) => Math.abs(a.startTime - metrics.start) - Math.abs(b.startTime - metrics.start))[0];
    if (resource) {
      metrics.resourceStart = resource.startTime;
      if (resource.requestStart > 0 && resource.responseStart > 0) {
        metrics.ttfb = resource.responseStart - resource.requestStart;
        metrics.download = resource.responseEnd - resource.responseStart;
      }
      const server = resource.serverTiming?.filter(item => /^[a-zA-Z0-9_-]{1,40}$/.test(item.name))
        .map(item => `${item.name} ${item.duration.toFixed(1)} ms`).join(", ");
      if (server) metrics.server = server;
    }
    if (purpose === "prefetch") this.prefetches.set(id, metrics);
    return result;
  }

  expectCommit(id: string, events: unknown[]) {
    if (this.enabled && this.selection?.id === id) this.selection.expected = events;
  }

  committed(id: string | null, events: unknown[], count: number) {
    const selection = this.selection;
    if (!this.enabled || !selection || selection.id !== id || !selection.expected ||
      events.length < selection.expected.length || selection.scheduled) return;
    selection.scheduled = true;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (this.selection !== selection) return;
      const request = selection.request;
      const relative = (time?: number) => time === undefined ? undefined : time - selection.start;
      this.publish({
        number: ++this.number,
        source: selection.source,
        clickToPaint: performance.now() - selection.start,
        requestStart: relative(request?.resourceStart ?? request?.start),
        headers: relative(request?.headers),
        body: relative(request?.body),
        parsed: relative(request?.parsed),
        ttfb: request?.ttfb,
        download: request?.download,
        server: request?.server,
        events: count,
      });
    }));
  }
}

export function ThreadTimingPanel({ rows, coldOnly, onColdOnly }: {
  rows: TimingRow[];
  coldOnly: boolean;
  onColdOnly: (value: boolean) => void;
}) {
  const ms = (value?: number) => value === undefined ? "unavailable" : `${value.toFixed(1)} ms`;
  return <details style={{ position: "fixed", right: 8, bottom: 8, zIndex: 1000, maxWidth: 360,
    maxHeight: "40vh", overflow: "auto", padding: 8, border: "1px solid #888", borderRadius: 6,
    background: "Canvas", color: "CanvasText", font: "12px/1.4 system-ui" }} open>
    <summary>Thread timing</summary>
    <label><input type="checkbox" checked={coldOnly} onChange={event => onColdOnly(event.target.checked)} /> Cold runs only</label>
    <p>Times from selection. Paint is the second animation frame.</p>
    <div role="log" aria-label="Thread timing results" aria-live="polite">
      {rows.map(row => <p key={row.number}>
        Run {row.number} · {row.source} · {row.events} events<br />
        Paint opportunity {ms(row.clickToPaint)}<br />
        Request start {ms(row.requestStart)}<br />
        Headers {ms(row.headers)} · body {ms(row.body)} · parsed {ms(row.parsed)}<br />
        TTFB {ms(row.ttfb)} · download {ms(row.download)}<br />
        {row.server && <>Server timing {row.server}</>}
      </p>)}
    </div>
  </details>;
}
