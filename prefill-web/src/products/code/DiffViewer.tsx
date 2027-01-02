import { CodeIcon } from "./CodeIcon";
import { Fragment, useRef, useState, type ReactNode } from "react";
import { changedRange, pairLines, parseDiff, type DiffFile, type DiffHunk, type DiffLine, type DiffSide } from "./diffModel";
import "./diffViewer.css";

export interface DiffAnchor { path: string; side: DiffSide; line: number; text: string }
export const anchorKey = (a: Pick<DiffAnchor, "path" | "side" | "line">) => JSON.stringify([a.path, a.side, a.line]);

function Syntax({ value, other }: { value: string; other?: string }) {
  let [start, end] = changedRange(value, other);
  // Extend partial identifier changes to whole words for easier scanning.
  if (end > start) {
    while (start > 0 && /[\w$]/.test(value[start - 1]) && /[\w$]/.test(value[start])) start--;
    while (end < value.length && /[\w$]/.test(value[end - 1]) && /[\w$]/.test(value[end])) end++;
  }
  const tokens = /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\/\/.*|#.*|\b(?:const|let|var|function|return|if|else|for|while|class|new|import|from|export|default|async|await|throw|try|catch|interface|type|extends|true|false|null|undefined|def|in|public|private|readonly|as)\b|\b\d+(?:\.\d+)?\b)/g;
  const pieces: ReactNode[] = [];
  function segment(s: string, offset: number, kind = "") {
    const bounds = [0, s.length, Math.max(0, Math.min(s.length, start - offset)), Math.max(0, Math.min(s.length, end - offset))].sort((a, b) => a - b);
    return bounds.slice(0, -1).map((a, i) => {
      const b = bounds[i + 1];
      if (a === b) return null;
      const highlight = other !== undefined && offset + a >= start && offset + b <= end && end > start;
      return <span key={offset + a} className={`${kind}${highlight ? " dv-word" : ""}`}>{s.slice(a, b)}</span>;
    });
  }
  let last = 0;
  for (const m of value.matchAll(tokens)) {
    const index = m.index!;
    if (index > last) pieces.push(...segment(value.slice(last, index), last));
    const token = m[0];
    const kind = /^["'`]/.test(token) ? "dv-string" : /^(\/\/|#)/.test(token) ? "dv-comment" : /^\d/.test(token) ? "dv-number" : "dv-keyword";
    pieces.push(...segment(token, index, kind));
    last = index + token.length;
  }
  if (last < value.length) pieces.push(...segment(value.slice(last), last));
  return <>{pieces}</>;
}

export function DiffFileBody({ file, mode, hideWhitespace = false, onComment, renderAfter, focused, visibleAnchors, renderHunkActions, tabAnchor, onAnchorFocus }: {
  file: DiffFile; mode: "unified" | "split"; hideWhitespace?: boolean;
  onComment?: (anchor: DiffAnchor, endLine?: number) => void;
  renderAfter?: (anchor: DiffAnchor) => ReactNode;
  focused?: string;
  visibleAnchors?: ReadonlySet<string>;
  renderHunkActions?: (hunk: DiffHunk, index: number) => ReactNode;
  tabAnchor?: string;
  onAnchorFocus?: (anchor: DiffAnchor) => void;
}) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const drag = useRef<DiffAnchor | null>(null);
  const dragged = useRef(false);
  const [dragRange, setDragRange] = useState<{ side: DiffSide; start: number; end: number } | null>(null);
  function pointerAnchor(x: number, y: number): DiffAnchor | undefined {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-gutter-anchor]");
    if (!el?.dataset.gutterAnchor) return undefined;
    try { return JSON.parse(el.dataset.gutterAnchor) as DiffAnchor; } catch { return undefined; }
  }
  function toggle(key: string) { setExpanded(prev => { const next = new Set(prev); if (next.has(key)) next.delete(key); else next.add(key); return next; }); }
  function anchor(line: DiffLine, side: DiffSide): DiffAnchor | undefined {
    const n = side === "old" ? line.oldLine : line.newLine;
    return n === undefined ? undefined : { path: file.path, side, line: n, text: line.text };
  }
  function cell(line: DiffLine | undefined, side: DiffSide, other?: DiffLine, hideNumber = false) {
    if (!line) return <div className="dv-cell dv-empty" />;
    const a = anchor(line, side);
    const key = a ? anchorKey(a) : "";
    return <div data-gutter-anchor={a ? JSON.stringify(a) : undefined} className={`dv-cell dv-${line.kind}${focused === key || (a && dragRange && a.side === dragRange.side && a.line >= dragRange.start && a.line <= dragRange.end) ? " dv-focused" : ""}`}>
      <span className="dv-number">{hideNumber ? "" : side === "old" ? line.oldLine : line.newLine}</span>
      {onComment && a && <button type="button" className="dv-comment-trigger" data-anchor={key} tabIndex={key === tabAnchor ? 0 : -1} onFocus={() => onAnchorFocus?.(a)} aria-label={`Diff line ${a.line}: ${side} side of ${file.path}. Add comment`} data-gutter-anchor={JSON.stringify(a)}
        onPointerDown={e => {
          if (e.button !== 0) return;
          drag.current = a; dragged.current = false;
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={e => {
          if (!drag.current) return;
          const end = pointerAnchor(e.clientX, e.clientY);
          if (!end || end.path !== a.path || end.side !== a.side) return;
          setDragRange({ side: a.side, start: Math.min(drag.current.line, end.line), end: Math.max(drag.current.line, end.line) });
        }}
        onPointerUp={e => {
          const start = drag.current, end = pointerAnchor(e.clientX, e.clientY);
          drag.current = null; setDragRange(null);
          if (!start || !end || end.path !== start.path || end.side !== start.side || end.line === start.line) return;
          dragged.current = true;
          onComment(end.line < start.line ? end : start, Math.max(end.line, start.line));
        }}
        onPointerCancel={() => { drag.current = null; setDragRange(null); }}
        onClick={() => { if (dragged.current) { dragged.current = false; return; } onComment(a); }}>+</button>}
      <span className="dv-sign">{line.kind === "add" ? "+" : line.kind === "del" ? "−" : " "}</span>
      <code><Syntax value={line.text} other={line.kind !== "context" && other?.kind !== "context" ? other?.text : undefined} /></code>
    </div>;
  }
  function after(a?: DiffAnchor) { return a && renderAfter ? renderAfter(a) : null; }
  return <div className={`dv-body dv-${mode}`}>
    {file.hunks.map((hunk, hi) => {
      const pairs = pairLines(hunk.lines, hideWhitespace);
      const rows: ReactNode[] = [];
      for (let i = 0; i < pairs.length;) {
        const p = pairs[i];
        if (p.left?.kind === "context") {
          let end = i;
          while (end < pairs.length && pairs[end].left?.kind === "context") end++;
          const key = `${hi}:${i}`;
          const hasFocus = pairs.slice(i, end).some(pair => [pair.left && anchor(pair.left, "old"), pair.right && anchor(pair.right, "new")].some(a => a && (anchorKey(a) === focused || visibleAnchors?.has(anchorKey(a)))));
          if (end - i > 8 && !expanded.has(key) && !hasFocus) {
            const hidden = end - i - 6;
            const slice = pairs.slice(i, i + 3);
            for (let j = 0; j < slice.length; j++) rows.push(renderPair(slice[j], `${i + j}`));
            rows.push(<button key={key} type="button" className="dv-context-toggle" onClick={() => toggle(key)}>Show {hidden} context lines</button>);
            for (let j = end - 3; j < end; j++) rows.push(renderPair(pairs[j], String(j)));
            i = end; continue;
          }
        }
        rows.push(renderPair(p, String(i))); i++;
      }
      function renderPair(p: ReturnType<typeof pairLines>[number], key: string) {
        const left = p.left && anchor(p.left, "old"), right = p.right && anchor(p.right, "new");
        if (mode === "split") return <Fragment key={key}>
          <div className="dv-pair">{cell(p.left, "old", p.right)}{cell(p.right, "new", p.left)}</div>
          {after(left)}{after(right)}
        </Fragment>;
        if (p.left?.kind === "context") return <Fragment key={key}>
          <div className="dv-unified-row"><span className="dv-number">{p.left.oldLine}</span>{cell(p.right, "new")}</div>{after(left)}{after(right)}
        </Fragment>;
        return <Fragment key={key}>
          {p.left && <><div className="dv-unified-row"><span className="dv-number">{p.left.oldLine}</span>{cell(p.left, "old", p.right, true)}</div>{after(left)}</>}
          {p.right && <><div className="dv-unified-row"><span className="dv-number" />{cell(p.right, "new", p.left)}</div>{after(right)}</>}
        </Fragment>;
      }
      return <Fragment key={hi}><div className="dv-hunk">{hunk.header}</div>{renderHunkActions?.(hunk, hi)}{rows}</Fragment>;
    })}
    {!file.hunks.length && <div className="dv-hunk">{file.raw.split("\n").slice(1).join("\n") || "No textual changes available."}</div>}
  </div>;
}

export function DiffViewer({ text }: { text: string }) {
  const [mode, setMode] = useState<"unified" | "split">("unified");
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const files = parseDiff(text);
  return <div className="dv-viewer">
    <div className="dv-controls"><button type="button" onClick={() => setMode(mode === "unified" ? "split" : "unified")}>{mode === "unified" ? "Split view" : "Unified view"}</button></div>
    {files.map(file => <section className="dv-file" key={file.path}>
      <button type="button" className="dv-file-head" aria-expanded={!hidden.has(file.path)} onClick={() => setHidden(prev => { const next = new Set(prev); if (next.has(file.path)) next.delete(file.path); else next.add(file.path); return next; })}>
        <span className="dv-path"><CodeIcon name="chevron" size={14} />{file.path}</span><span className="dv-counts">+{file.additions} −{file.deletions}</span>
      </button>
      {!hidden.has(file.path) && <DiffFileBody file={file} mode={mode} />}
    </section>)}
    {!files.length && <pre>{text}</pre>}
  </div>;
}
