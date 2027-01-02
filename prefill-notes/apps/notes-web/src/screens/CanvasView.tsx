import { CanvasArtwork } from "./CanvasArtwork";
import { CanvasProperties } from "./CanvasProperties";
import {Glyph} from "./Glyph";

import { Icon, type IconName } from "../icons";
import * as D from "../notes/draw";

import { FileLightbox } from "./FileView";
import { TOOLS, ISLAND, LIFT, measure, Btn, Minimap } from "./canvas-tools";
import type { useCanvasController } from "./useCanvasController";

export function CanvasView({ c }: { c: ReturnType<typeof useCanvasController> }) {
  const {
    page,
    onChange,
    stored,
    onOpenPdf,
    usedIn,
    onOpenPage,
    root,
    files,
    anyFiles,
    cm,
    doc,
    view,
    setView,
    tool,
    setTool,
    keepTool,
    setKeepTool,
    setHover,
    notice,
    setNotice,
    hist,
    setSpace,
    ready,
    snapOn,
    setSnapOn,
    doUndo,
    doRedo,
    addImages,
    addAny,
    exportAs,
    rectOfView,
    toCanvas,
    zoomBy,
    fit,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    viewing,
    setViewing,
    onDoubleClick,
    onContextMenu,
    onKeyDown,
    onPaste,
    nothing,
    cursor,
    gridStep,
  } = c;
  return (
    <div
      ref={root}
      tabIndex={0}
      role="application"
      aria-label="Drawing board"
      onKeyDown={onKeyDown}
      onKeyUp={(e) => e.code === "Space" && setSpace(false)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setSpace(false)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={() => setHover(null)}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      onPaste={onPaste}
      onDragOver={(e) => e.dataTransfer.types.includes("Files") && e.preventDefault()}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        void addAny(e.dataTransfer.files, toCanvas(e));
      }}
      className="drawing-board enter-fade relative h-full min-h-[60dvh] touch-none overflow-hidden bg-side outline-none select-none"
      style={{
        cursor,
        backgroundImage: snapOn ? "radial-gradient(color-mix(in srgb, var(--color-ink) 16%, transparent) 1px, transparent 1.4px)" : undefined,
        backgroundSize: `${gridStep * view.k}px ${gridStep * view.k}px`,
        backgroundPosition: `${view.x}px ${view.y}px`,
      }}
    >
      <CanvasArtwork c={c} />

      {/* tools */}
      <div data-ui className={`drawing-tools absolute top-3 left-1/2 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-0.5 overflow-x-auto overscroll-x-contain p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${ISLAND}`} style={{ boxShadow: LIFT }} role="toolbar" aria-label="Drawing tools" onPointerDown={(e) => e.stopPropagation()}>
        <Btn on={keepTool} label="Keep the tool after drawing (Q)" onClick={() => setKeepTool((k) => !k)}>
          <Glyph name="lock" />
        </Btn>
        <span aria-hidden className="mx-1 h-5 w-px bg-hair" />
        {TOOLS.map((t, i) => (
          <span key={t.tool} className="flex">
            {(i === 2 || i === 8) && <span aria-hidden className="mx-1 my-2 w-px bg-hair" />}
            <Btn on={tool === t.tool} hint={t.key} label={`${t.label} (${t.key})`} onClick={() => (setTool(t.tool), t.tool === "image" && files.current?.click())}>
              <Glyph name={t.tool} />
            </Btn>
          </span>
        ))}
      </div>

      {/* title */}
      <input
        aria-label="Drawing title"
        value={page.data.title}
        onChange={(e) => onChange({ title: e.target.value })}
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === "Enter" && root.current?.focus()}
        placeholder="Untitled drawing"
        data-ui
        className="drawing-title absolute top-[68px] left-3 w-[min(220px,calc(100%-1.5rem))] truncate rounded-md bg-transparent px-2 py-1 text-[14px] font-semibold tracking-[-0.01em] outline-none placeholder:text-muted/60 hover:bg-hair/40 focus:bg-paper focus:ring-1 focus:ring-ink"
      />

      {usedIn.length > 0 && (
        <button
          type="button"
          data-ui
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            cm.at(r.left, r.bottom + 4, usedIn.slice(0, 12).map((p) => ({ label: p.data.title || "Untitled", icon: "file" as IconName, onSelect: () => onOpenPage(p.id) })));
          }}
          className="drawing-title absolute top-[70px] left-[236px] px-2 py-1 font-mono text-[11px] text-muted hover:text-ink"
        >
          Also in {usedIn.length} {usedIn.length === 1 ? "page" : "pages"}
        </button>
      )}

      {/* properties */}
      <CanvasProperties c={c} />

      {nothing && ready && tool==="select" && (
        <div className="enter-fade pointer-events-none absolute inset-0 grid place-items-center text-center font-mono text-[12px] text-muted">
          <div className="space-y-1.5">
            <Icon name="canvas" size={3} className="mx-auto opacity-30" />
            <p className="max-md:hidden">R box · O ellipse · D diamond · A arrow · P pen · T text</p>
            <p className="md:hidden">Choose a tool to start. Pinch to zoom.</p>
            <p className="max-md:hidden">Double-click anywhere to write, scroll to pan, pinch or ⌘-scroll to zoom</p>
          </div>
        </div>
      )}

      {notice && (
        <button type="button" onPointerDown={(e) => e.stopPropagation()} onClick={() => setNotice("")} data-ui className={`enter-fade absolute bottom-16 left-1/2 -translate-x-1/2 px-3.5 py-2 text-[13px] ${ISLAND}`} style={{ boxShadow: LIFT }}>
          {notice}
        </button>
      )}

      {ready && doc.els.length > 0 && <Minimap doc={doc} view={view} size={rectOfView()} measure={measure} onJump={(p) => { const r = rectOfView(); setView((v) => ({ ...v, x: r.width / 2 - p.x * v.k, y: r.height / 2 - p.y * v.k })); }} />}

      {/* zoom, history, grid, export */}
      <div data-ui className="drawing-actions absolute bottom-3 left-3 flex items-center gap-2" onPointerDown={(e) => e.stopPropagation()}>
        <div className={`flex items-center p-0.5 ${ISLAND}`} style={{ boxShadow: LIFT }}>
          <Btn label="Zoom out (⌘-)" onClick={() => zoomBy(0.8)}>
            <Icon name="minus" />
          </Btn>
          <button type="button" aria-label="Reset zoom to 100%" title="Reset zoom" onClick={() => setView((v) => D.zoomAt(v, 1, rectOfView().width / 2, rectOfView().height / 2))} className="h-9 min-w-14 rounded-lg px-2 font-mono text-[12px] hover:bg-hair/60">
            {Math.round(view.k * 100)}%
          </button>
          <Btn label="Zoom in (⌘+)" onClick={() => zoomBy(1.25)}>
            <Icon name="plus" />
          </Btn>
          <Btn label="Fit drawing (⇧1)" onClick={() => fit()}>
            <Icon name="fit" />
          </Btn>
        </div>
        <div className={`flex items-center p-0.5 ${ISLAND}`} style={{ boxShadow: LIFT }}>
          <Btn label="Undo (⌘Z)" disabled={!hist.undo} onClick={doUndo}>
            <Icon name="undo" />
          </Btn>
          <Btn label="Redo (⇧⌘Z)" disabled={!hist.redo} onClick={doRedo}>
            <Icon name="redo" />
          </Btn>
        </div>
        <div className={`flex items-center p-0.5 ${ISLAND}`} style={{ boxShadow: LIFT }}>
          <Btn label="Snap to grid (G)" on={snapOn} onClick={() => setSnapOn((s) => !s)}>
            <Icon name="grid" />
          </Btn>
          <Btn
            label="Export"
            onClick={() => {
              const r = root.current!.getBoundingClientRect();
              cm.at(r.left + 12, r.bottom - 120, [
                { label: "Export as PNG", icon: "image", onSelect: () => void exportAs("png") },
                { label: "Export as SVG", icon: "download", onSelect: () => void exportAs("svg") },
              ]);
            }}
          >
            <Icon name="download" />
          </Btn>
        </div>
      </div>

      <input
        ref={files}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files) void addImages(e.target.files);
          e.target.value = "";
          setTool("select");
        }}
      />
      <input
        ref={anyFiles}
        type="file"
        multiple
        hidden
        aria-label="Add files"
        onChange={(e) => {
          if (e.target.files) void addAny(e.target.files);
          e.target.value = "";
        }}
      />
      {viewing && stored.get(viewing) && <FileLightbox id={viewing} rec={stored.get(viewing)!.data} onClose={() => setViewing(null)} onOpenPdf={onOpenPdf} />}
      {cm.menu}
    </div>
  );

}
