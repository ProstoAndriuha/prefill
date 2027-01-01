import { type CSSProperties, type ReactNode } from "react";

import * as D from "../notes/draw";
import type { Arrow, El } from "../notes/draw";

import { fileKind } from "../notes/files";
import { formatBytes } from "../format";

import { INK, PAPER, measure, sizeCss, CardMedia } from "./canvas-tools";
import type { CanvasProps } from "./useCanvasState";
import type { useCanvasState } from "./useCanvasState";
import type { useCanvasHistory } from "./useCanvasHistory";
import type { useCanvasFiles } from "./useCanvasFiles";
import type { useCanvasPointers } from "./useCanvasPointers";
import type { useCanvasCommands } from "./useCanvasCommands";

export function useCanvasRendering(previous: CanvasProps
  & ReturnType<typeof useCanvasState>
  & ReturnType<typeof useCanvasHistory>
  & ReturnType<typeof useCanvasFiles>
  & ReturnType<typeof useCanvasPointers>
  & ReturnType<typeof useCanvasCommands>) {
  const {
    stored,
    onOpenPdf,
    doc,
    view,
    tool,
    sel,
    draft,
    erasing,
    hover,
    edit,
    setEdit,
    space,
    defaults,
    selected,
    only,
    finishEdit,
    imageUrl,
  } = previous;
  const bounds = (e: El) => D.boundsOf(doc, e, measure);
  const all = draft ? [...doc.els, draft] : doc.els;
  const nothing = doc.els.length === 0 && !draft;
  const cursor = tool === "hand" || space ? "grab" : tool === "select" ? (hover ? "move" : "default") : tool === "image" ? "copy" : "crosshair";
  const handle = 10 / view.k;
  const gridStep = 16 * view.k < 9 ? 64 : 16 * view.k < 14 ? 32 : 16;
  const ghost = (id: string) => (id === "draft" ? 0.55 : erasing.has(id) ? 0.2 : 1);

  function field(e: El, cls: string, css?: CSSProperties) {
    return (
      <textarea
        autoFocus
        aria-label="Text"
        value={edit!.text}
        rows={Math.max(1, edit!.text.split("\n").length)}
        onChange={(ev) => setEdit({ id: e.id, text: ev.target.value })}
        onBlur={() => finishEdit()}
        onKeyDown={(ev) => {
          if (ev.key === "Escape") {
            ev.preventDefault();
            finishEdit(false);
          } else if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey)) {
            ev.preventDefault();
            finishEdit();
          }
          ev.stopPropagation();
        }}
        className={`pointer-events-auto block w-full resize-none overflow-hidden bg-transparent outline-none ${cls}`}
        style={css}
      />
    );
  }

  function renderEl(e: El) {
    const editing = edit?.id === e.id;
    if (e.t === "box") {
      const dark = e.style === "dark";
      const ink = e.color ?? INK;
      const bg = e.fill ?? (dark ? ink : PAPER);
      const text = e.fill ? "#1e1e1e" : dark ? PAPER : INK;
      const sw = e.weight ?? 2;
      const shaped = e.shape === "ellipse" || e.shape === "diamond";
      const dash = e.style === "dashed" ? "dashed" : "solid";
      const first = e.title;
      return (
        <div
          key={e.id}
          className={`absolute ${shaped ? "flex items-center justify-center px-[14%] text-center" : "overflow-hidden px-4 py-2.5"}`}
          style={{
            ...sizeCss(e),
            color: text,
            opacity: ghost(e.id),
            ...(e.shape === "diamond"
              ? {}
              : { background: bg, border: `${sw}px ${dash} ${ink}`, borderRadius: e.shape === "ellipse" ? "50%" : 10 }),
          }}
        >
          {e.shape === "diamond" && (
            <svg className="absolute inset-0 overflow-visible" width={e.w} height={e.h} aria-hidden>
              <polygon points={`${e.w / 2},0 ${e.w},${e.h / 2} ${e.w / 2},${e.h} 0,${e.h / 2}`} fill={bg} stroke={ink} strokeWidth={sw} strokeLinejoin="round" strokeDasharray={dash === "dashed" ? "6 5" : undefined} />
            </svg>
          )}
          <div className={`relative ${shaped ? "w-full" : ""}`}>
            {editing ? (
              field(e, `text-[16px] leading-[1.35] font-semibold ${shaped ? "text-center" : ""}`)
            ) : (
              <>
                <div className="text-[16px] leading-[1.35] font-semibold break-words whitespace-pre-wrap">{first}</div>
                {e.sub && <div className="mt-0.5 font-mono text-[12px] leading-[1.4] break-words whitespace-pre-wrap opacity-70">{e.sub}</div>}
              </>
            )}
          </div>
        </div>
      );
    }
    if (e.t === "sticky") {
      return (
        <div key={e.id} className="absolute overflow-hidden rounded-md" style={{ ...sizeCss(e), background: "#ffec99", color: "#1e1e1e", boxShadow: "0 0 0 1px rgba(0,0,0,.08), 0 2px 8px rgba(0,0,0,.18)", opacity: ghost(e.id) }}>
          <div className="px-3.5 py-3">
            {editing ? field(e, "text-[15px] leading-[1.5] font-medium") : <div className="text-[15px] leading-[1.5] font-medium break-words whitespace-pre-wrap">{e.text}</div>}
          </div>
        </div>
      );
    }
    if (e.t === "text") {
      const size = D.TEXT_SIZES[e.size - 1];
      const css: CSSProperties = { fontSize: size, lineHeight: 1.35, fontWeight: e.bold ? 700 : 400, color: e.color ?? INK };
      return (
        <div key={e.id} className="absolute whitespace-pre" style={{ left: e.x, top: e.y, minWidth: 8, opacity: ghost(e.id), ...css }}>
          {editing ? field(e, "whitespace-pre", { ...css, width: Math.max(80, measure(edit!.text, size, e.bold).w + 24) }) : e.text}
        </div>
      );
    }
    if (e.t === "file") {
      const rec = stored.get(e.blob)?.data;
      const kind = fileKind(e.mime, e.name);
      const only = sel.length === 1 && sel[0] === e.id;
      if (e.embed && rec && kind !== "other") {
        // Shown in place. The media takes the pointer only once the card is selected, so a click on an
        // unselected card still selects and drags it, and a selected one can be played.
        return (
          <div key={e.id} className="absolute flex flex-col overflow-hidden bg-paper" style={{ ...sizeCss(e), border: `1.5px solid ${INK}`, opacity: ghost(e.id) }}>
            <div className="flex h-6 shrink-0 items-center border-b px-2 font-mono text-[11px]" style={{ borderColor: INK }}>
              <span className="truncate">{e.name}</span>
            </div>
            <div className="min-h-0 flex-1" style={{ pointerEvents: only ? "auto" : "none" }} onPointerDown={(ev) => only && ev.stopPropagation()}>
              <CardMedia id={e.blob} rec={rec} kind={kind} onOpenPdf={onOpenPdf} />
            </div>
          </div>
        );
      }
      return (
        <div key={e.id} title="Double-click to open" className="notch-sm absolute flex items-center gap-2 overflow-hidden bg-hair/60 px-2.5 text-[13px]" style={{ ...sizeCss(e), opacity: ghost(e.id) }}>
          <span className="shrink-0 font-mono text-[10px] font-semibold text-muted">
            {kind === "pdf" ? "PDF" : kind === "video" ? "VID" : kind === "audio" ? "AUD" : kind === "image" ? "IMG" : (e.name.split(".").pop() ?? "").slice(0, 4).toUpperCase() || "FILE"}
          </span>
          <span className="min-w-0 flex-1 truncate">{e.name}</span>
          <span className="shrink-0 font-mono text-[11px] text-muted">{rec ? formatBytes(rec.size) : "…"}</span>
        </div>
      );
    }
    if (e.t === "image") {
      const src = imageUrl(e.blob);
      return src ? (
        <img key={e.id} src={src} alt="" draggable={false} className="absolute" style={{ ...sizeCss(e), borderRadius: 6, boxShadow: "0 0 0 1px rgba(0,0,0,.12), 0 2px 8px rgba(0,0,0,.14)", opacity: ghost(e.id) }} />
      ) : (
        <div key={e.id} className="absolute grid place-items-center font-mono text-[11px] text-muted" style={{ ...sizeCss(e), borderRadius: 6, border: `1px dashed ${INK}` }}>
          loading image…
        </div>
      );
    }
    return null;
  }

  const arrows = all.filter((e): e is Arrow => e.t === "arrow");
  const selBounds = selected.map((e) => ({ e, r: bounds(e) }));
  const group = selected.length > 1 ? D.contentBounds(doc, sel, measure) : null;
  const resizable = only && D.rectOf(only) ? D.rectOf(only)! : null;

  // The properties panel: for what is selected, or for what the active tool will draw.
  const drawing = ["rect", "diamond", "ellipse", "arrow", "line", "pen", "text"].includes(tool);
  const subject = selected.length ? selected : null;
  const kinds = new Set(subject ? subject.map((e) => e.t) : tool === "rect" || tool === "diamond" || tool === "ellipse" ? ["box"] : drawing ? [tool === "line" ? "arrow" : tool] : []);
  const showPanel = !edit && (subject !== null || drawing);
  const first = subject?.[0] as (El & Record<string, unknown>) | undefined;
  const cur = (k: "color" | "fill" | "weight") => (first ? (first[k] as string | number | undefined) : defaults[k]);
  const colored = kinds.has("box") || kinds.has("arrow") || kinds.has("pen") || kinds.has("text");
  const weighted = kinds.has("box") || kinds.has("arrow") || kinds.has("pen");

  const row = (label: string, children: ReactNode) => (
    <div>
      <div className="mb-1 text-[12px] font-medium text-muted">{label}</div>
      <div className="flex flex-wrap items-center gap-0.5">{children}</div>
    </div>
  );

  return {
    bounds,
    all,
    nothing,
    cursor,
    handle,
    gridStep,
    ghost,
    renderEl,
    arrows,
    selBounds,
    group,
    resizable,
    subject,
    kinds,
    showPanel,
    cur,
    colored,
    weighted,
    row,
  };
}
