import { AppMenuButton } from "../AppRail";
import { Logo } from "../ui";
import type {LibraryView} from "./Library";
import { lazy, Suspense, useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { useContextMenu, type MenuItem } from "../ContextMenu";
import { Icon, type IconName } from "../icons";
import { TYPE_PAGE, TYPE_TAB, dragHas, dragging } from "../notes/dnd";
import { pathOf, type Folder } from "../notes/tree";
import type { Entry, FileRec, Page, Picture } from "../notes/types";
import { MAX_GROUPS, leafCount, type Action, type Edge, type Leaf, type Workspace } from "../notes/workspace";
import { modKey } from "../platform";
import { Editor } from "./Editor";
import { Canvas } from "./Canvas";
import type { Doc } from "../notes/draw";
const PdfReader = lazy(() => import("./PdfReader").then((m) => ({ default: m.PdfReader })));
import { isCanvas, isPdfPage } from "../notes/page";
import { backlinks } from "../notes/links";
import { DrawingThumb, PageGlyph, excerptOf, whenLabel } from "./PageBits";

export type GroupCtx = {
  library: (view: LibraryView) => void;
  search: () => void;
  ws: Workspace;
  dispatch: (a: Action) => void;
  pages: Map<string, Entry<Page>>;
  folders: Folder[];
  onEdit: (id: string, patch: Partial<Pick<Page, "title" | "body" | "notebook" | "icon" | "paper" | "font" | "starred">>) => void;
  onNewPage: () => void;
  onNewCanvas: () => void;
  /** A drawing made from inside a text page: created, not opened. */
  createDrawing: () => string;
  /** A page made by a [[link]] to something that doesn't exist yet. */
  createPage: (title: string) => string;
  /** Files dropped on an empty pane or a PDF: PDFs and text files become pages. */
  onImportFiles: (files: File[]) => void;
  images: Map<string, Entry<Picture>>;
  exportDrawing: (doc: Doc, save: (svg: string) => void) => void;
  saveImage: (dataUrl: string) => Promise<string | null>;
  files: Map<string, Entry<FileRec>>;
  saveFile: (f: File) => Promise<string | null>;
  onOpenPdf: (fileId: string) => void;
  onReveal: (page: string) => void;
  onExport: (page: Entry<Page>) => void;
  pageActions?: MenuItem[];
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  /** Phone layout: one pane, a back button instead of tabs. */
  phone?: boolean;
  onBack?: () => void;
  /** Distraction-free writing: sidebar, tabs and status bar step aside. */
  focusMode?: boolean;
  onToggleFocus?: () => void;
};

type Zone = Edge | "center";

/** Which part of a group a drag is over: near an edge splits that side, the middle drops in. */
function zoneAt(e: { clientX: number; clientY: number }, r: DOMRect): Zone {
  const d: [number, Edge][] = [
    [(e.clientX - r.left) / r.width, "left"],
    [1 - (e.clientX - r.left) / r.width, "right"],
    [(e.clientY - r.top) / r.height, "top"],
    [1 - (e.clientY - r.top) / r.height, "bottom"],
  ];
  const [m, edge] = d.reduce((a, b) => (b[0] < a[0] ? b : a));
  return m > 0.27 ? "center" : edge;
}

const ZONE_BOX: Record<Zone, string> = {
  center: "inset-0",
  left: "inset-y-0 left-0 w-1/2",
  right: "inset-y-0 right-0 w-1/2",
  top: "inset-x-0 top-0 h-1/2",
  bottom: "inset-x-0 bottom-0 h-1/2",
};

function BarButton({ icon, label, onClick, disabled }: { icon: IconName; label: string; onClick: (e: React.MouseEvent<HTMLButtonElement>) => void; disabled?: boolean }) {
  return (
    <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick} className="notch-sm grid size-7 shrink-0 place-items-center pointer-coarse:size-10 text-muted hover:bg-ink hover:text-paper disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-muted">
      <Icon name={icon} />
    </button>
  );
}

export function Group({ leaf, index, ctx }: { leaf: Leaf; index: number; ctx: GroupCtx }) {
  const { ws, dispatch, pages, folders } = ctx;
  const cm = useContextMenu();
  const strip = useRef<HTMLDivElement>(null);
  const [tabDrop, setTabDrop] = useState<number | null>(null);
  const [zone, setZone] = useState<Zone | null>(null);
  const focused = leaf.id === ws.focus;
  const count = leafCount(ws);
  const canSplit = count < MAX_GROUPS && !ctx.phone;
  const active = leaf.active ? pages.get(leaf.active) : undefined;
  const tabs = leaf.tabs.filter((t) => pages.has(t));

  // keep the active tab in view when there are more tabs than fit
  useEffect(() => {
    if (leaf.active) strip.current?.querySelector(`[data-tab="${CSS.escape(leaf.active)}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [leaf.active, tabs.length]);

  const newId = () => crypto.randomUUID();
  const split = (edge: Edge, page?: string) => dispatch({ type: "split", group: leaf.id, edge, id: newId(), page });
  const path = (p: Entry<Page>) => [...pathOf(folders, p.data.notebook).map((f) => f.data.name), p.data.title || "Untitled"].join(" / ");

  // ── dropping tabs and pages from the sidebar

  const readDrag = (e: DragEvent): { page: string; from?: string } | null => {
    const raw = e.dataTransfer.getData(TYPE_TAB);
    if (raw) {
      try {
        const v = JSON.parse(raw);
        if (typeof v.page === "string" && typeof v.from === "string") return v;
      } catch {
        /* not ours */
      }
      return null;
    }
    const page = e.dataTransfer.getData(TYPE_PAGE);
    return page && pages.has(page) ? { page } : null;
  };

  /** Dropping a group's only tab on itself would do nothing, so don't offer it. */
  const pointless = () => dragging.tab?.from === leaf.id && leaf.tabs.length === 1;

  function dropOnTabs(e: DragEvent, at: number) {
    e.preventDefault();
    e.stopPropagation();
    setTabDrop(null);
    const d = readDrag(e);
    if (!d) return;
    if (d.from) dispatch({ type: "move", page: d.page, from: d.from, to: leaf.id, index: at });
    else dispatch({ type: "open", page: d.page, group: leaf.id });
  }

  function overTabs(e: DragEvent, at: number) {
    if (!dragHas(e, TYPE_TAB, TYPE_PAGE)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";
    setZone(null);
    setTabDrop(at);
  }

  function overBody(e: DragEvent) {
    if (!dragHas(e, TYPE_TAB, TYPE_PAGE)) return;
    // capture phase: the editor must not also treat this as a text drop
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";
    if (pointless()) return setZone(null);
    const z = zoneAt(e, e.currentTarget.getBoundingClientRect());
    setTabDrop(null);
    setZone(z !== "center" && !canSplit ? "center" : z);
  }

  function dropOnBody(e: DragEvent) {
    if (!dragHas(e, TYPE_TAB, TYPE_PAGE)) return;
    e.preventDefault();
    e.stopPropagation();
    const z = zone ?? "center";
    setZone(null);
    const d = readDrag(e);
    if (!d || pointless()) return;
    if (z !== "center") dispatch({ type: "split", group: leaf.id, edge: z, id: newId(), page: d.page, from: d.from });
    else if (d.from) dispatch({ type: "move", page: d.page, from: d.from, to: leaf.id });
    else dispatch({ type: "open", page: d.page, group: leaf.id });
  }

  // ── the tab menu: what you'd expect from a browser, plus the editor things

  function tabMenu(e: React.MouseEvent, id: string) {
    const p = pages.get(id);
    if (!p) return;
    const pinned = leaf.pinned.includes(id);
    const at = leaf.tabs.indexOf(id);
    const loose = leaf.tabs.filter((t) => !leaf.pinned.includes(t));
    const others = ws.closed.some((c) => !leaf.tabs.includes(c));
    const next = count > 1 ? true : false;
    const items: MenuItem[] = [
      { label: pinned ? "Unpin tab" : "Pin tab", icon: "pin", hint: "Alt P", onSelect: () => dispatch({ type: "pin", group: leaf.id, page: id, pinned: !pinned }) },
      "sep",
      { label: "Close", icon: "x", hint: "Alt W", onSelect: () => dispatch({ type: "close", group: leaf.id, page: id }) },
      { label: "Close other tabs", disabled: loose.filter((t) => t !== id).length === 0, onSelect: () => dispatch({ type: "closeOthers", group: leaf.id, page: id }) },
      { label: "Close tabs to the right", disabled: !leaf.tabs.slice(at + 1).some((t) => !leaf.pinned.includes(t)), onSelect: () => dispatch({ type: "closeRight", group: leaf.id, page: id }) },
      { label: "Close all tabs", disabled: loose.length === 0, onSelect: () => dispatch({ type: "closeAll", group: leaf.id }) },
      { label: "Reopen closed tab", icon: "undo", hint: "Alt ⇧ T", disabled: !others, onSelect: () => dispatch({ type: "reopen" }) },
      "sep",
      { label: "Split right", icon: "split-right", hint: `${modKey} \\`, disabled: !canSplit, onSelect: () => split("right", id) },
      { label: "Split down", icon: "split-down", hint: `${modKey} ⇧ \\`, disabled: !canSplit, onSelect: () => split("bottom", id) },
      ...(next
        ? [{ label: "Move to the other group", icon: "split-right" as IconName, onSelect: () => moveToOther(id) }]
        : []),
      "sep",
      { label: "Show in sidebar", icon: "folder", onSelect: () => ctx.onReveal(id) },
      { label: "Copy path", icon: "copy", onSelect: () => void navigator.clipboard?.writeText(path(p)) },
      { label: "Export as markdown", icon: "download", onSelect: () => ctx.onExport(p) },
    ];
    cm.show(e, items);
  }

  function moveToOther(page: string) {
    const order = flat(ws);
    const i = order.indexOf(leaf.id);
    const to = order[(i + 1) % order.length];
    if (to !== leaf.id) dispatch({ type: "move", page, from: leaf.id, to });
  }

  function moreMenu(e: React.MouseEvent<HTMLButtonElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    const loose = leaf.tabs.filter((t) => !leaf.pinned.includes(t));
    cm.at(r.right - 190, r.bottom + 2, [
      ...(active
        ? [
            { label: "Page options", onSelect: () => ctx.library({ kind: "manage", id: active.id }) },
            {
              label: leaf.pinned.includes(active.id) ? "Unpin tab" : "Pin tab",
              onSelect: () => dispatch({ type: "pin", group: leaf.id, page: active.id, pinned: !leaf.pinned.includes(active.id) }),
            },
          ]
        : []),
      { label: "Single editor", icon: "file", disabled: count < 2, onSelect: () => dispatch({ type: "single" }) },
      { label: "Split right", icon: "split-right", hint: `${modKey} \\`, disabled: !leaf.active || !canSplit, onSelect: () => split("right") },
      { label: "Split down", icon: "split-down", hint: `${modKey} ⇧ \\`, disabled: !leaf.active || !canSplit, onSelect: () => split("bottom") },
      "sep",
      {
        label: "Reopen closed tab",
        icon: "undo",
        hint: "Alt ⇧ T",
        disabled: !ws.closed.some((c) => !leaf.tabs.includes(c)),
        onSelect: () => dispatch({ type: "reopen" }),
      },
      { label: "Close all tabs", icon: "x", disabled: loose.length === 0, onSelect: () => dispatch({ type: "closeAll", group: leaf.id }) },
      "sep",
      { label: "Make all panes equal", disabled: count < 2, onSelect: () => dispatch({ type: "equalize" }) },
    ]);
  }

  // ── keyboard inside the tab strip

  function tabKeys(e: KeyboardEvent, id: string) {
    const i = tabs.indexOf(id);
    const go = (n: number) => {
      e.preventDefault();
      const to = tabs[(n + tabs.length) % tabs.length];
      dispatch({ type: "activate", group: leaf.id, page: to });
      requestAnimationFrame(() => strip.current?.querySelector<HTMLElement>(`[data-tab="${CSS.escape(to)}"]`)?.focus());
    };
    if (e.key === "ArrowRight") go(i + 1);
    else if (e.key === "ArrowLeft") go(i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(tabs.length - 1);
    else if (e.key === "Delete") {
      e.preventDefault();
      dispatch({ type: "close", group: leaf.id, page: id });
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      dispatch({ type: "activate", group: leaf.id, page: id });
    } else if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
      const r = e.currentTarget.getBoundingClientRect();
      tabMenu({ clientX: r.left + 12, clientY: r.bottom, preventDefault() {}, stopPropagation() {} } as React.MouseEvent, id);
    }
  }

  const compact = ctx.focusMode && !ctx.phone;
  return (
    <section
      aria-label={`Editor group ${index + 1}`}
      onPointerDownCapture={() => dispatch({ type: "focus", group: leaf.id })}
      className="@container flex min-h-0 min-w-0 flex-1 flex-col"
    >
      {compact ? (
        <div className="flex h-10 shrink-0 items-center justify-end border-b border-hair bg-side px-3 pointer-coarse:h-12">
          <button type="button" className="action h-8" onClick={ctx.onToggleFocus}>
            Exit focus mode <span className="kbd">Esc</span>
          </button>
        </div>
      ) : ctx.phone ? (
        <div className="note-nav flex h-12 shrink-0 items-center border-b border-hair px-2">
          {!ctx.focusMode && <AppMenuButton />}
          {!ctx.focusMode && <Logo />}
          <button type="button" onClick={ctx.onBack} aria-label="Back to notes" className="flex h-11 items-center gap-1 pr-2 text-[16px] font-medium">
            <Icon name="chevron-left" />
          </button>
          <button className="ml-auto flex h-11 items-center gap-1.5 px-2 text-sm" onClick={() => ctx.library("Open pages")} aria-label={`Open pages, ${leaf.tabs.length} tabs`}>
            <Icon name="file" /> {leaf.tabs.length}
          </button>
          <BarButton icon="plus" label="New page" onClick={() => ctx.library("New")} />
          <BarButton
            icon="more"
            label="More"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              cm.at(r.right - 200, r.bottom + 2, [
                { label: "Search notes", icon: "search", onSelect: ctx.search },
                ...(active ? [{ label: "Page options", onSelect: () => ctx.library({ kind: "manage", id: active.id }) }] : []),
                { label: "New drawing", icon: "canvas", onSelect: ctx.onNewCanvas },
                ...(ctx.pageActions ?? []),
                ...(active ? ["sep", { label: "Close this page", icon: "x", onSelect: () => dispatch({ type: "close", group: leaf.id, page: active.id }) }] as MenuItem[] : []),
                { label: "Reopen closed page", icon: "undo", disabled: !ws.closed.length, onSelect: () => dispatch({ type: "reopen" }) },
              ]);
            }}
          />
        </div>
      ) : (
        <div className="flex h-10 shrink-0 items-center border-b border-hair bg-side pointer-coarse:h-12">
          {index === 0 && !ctx.sidebarOpen && (
            <span className="pl-2">
              <BarButton icon="sidebar-off" label="Show the sidebar (Alt B)" onClick={ctx.onToggleSidebar} />
            </span>
          )}
          <div
            ref={strip}
            role="tablist"
            aria-label="Open pages"
            onWheel={(e) => {
              if (strip.current && Math.abs(e.deltaY) > Math.abs(e.deltaX)) strip.current.scrollLeft += e.deltaY;
            }}
            onDoubleClick={(e) => {
              if (e.target === e.currentTarget || (e.target as HTMLElement).dataset.fill) ctx.onNewPage();
            }}
            onDragOver={(e) => overTabs(e, tabs.length)}
            onDrop={(e) => dropOnTabs(e, tabs.length)}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setTabDrop(null);
            }}
            className="flex h-full min-w-0 flex-1 items-center gap-1 overflow-x-auto px-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {tabs.map((id, i) => {
              const p = pages.get(id)!;
              const on = leaf.active === id;
              const pinned = leaf.pinned.includes(id);
              const name = p.data.title || "Untitled";
              return (
                <div
                  key={id}
                  role="tab"
                  data-tab={id}
                  tabIndex={on ? 0 : -1}
                  aria-selected={on}
                  title={path(p)}
                  draggable
                  onDragStart={(e) => {
                    dragging.tab = { page: id, from: leaf.id };
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData(TYPE_TAB, JSON.stringify({ page: id, from: leaf.id }));
                    e.dataTransfer.setData("text/plain", name);
                  }}
                  onDragEnd={() => {
                    dragging.tab = null;
                    setTabDrop(null);
                    setZone(null);
                  }}
                  onDragOver={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    overTabs(e, e.clientX < r.left + r.width / 2 ? i : i + 1);
                  }}
                  onDrop={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    dropOnTabs(e, e.clientX < r.left + r.width / 2 ? i : i + 1);
                  }}
                  onClick={() => dispatch({ type: "activate", group: leaf.id, page: id })}
                  onAuxClick={(e) => {
                    if (e.button === 1) {
                      e.preventDefault();
                      dispatch({ type: "close", group: leaf.id, page: id });
                    }
                  }}
                  onMouseDown={(e) => e.button === 1 && e.preventDefault()}
                  onKeyDown={(e) => tabKeys(e, id)}
                  onContextMenu={(e) => tabMenu(e, id)}
                  style={pinned ? { width: 32 } : { flex: "0 1 180px", minWidth: 96 }}
                  className="enter-fade group relative shrink-0 cursor-pointer text-[13px] outline-none select-none"
                >
                  {/* the drop marker sits in the gap, outside the clipped face */}
                  {tabDrop === i && <span aria-hidden className="absolute -left-[4px] inset-y-0 z-10 w-[3px] bg-ink" />}
                  {tabDrop === i + 1 && i === tabs.length - 1 && <span aria-hidden className="absolute -right-[4px] inset-y-0 z-10 w-[3px] bg-ink" />}
                  <div
                    className={`notch-sm flex h-7 pointer-coarse:h-9 items-center ${pinned ? "justify-center" : "gap-2 pr-1 pl-2.5"} ${
                      on ? (focused ? "bg-ink text-paper" : "bg-muted text-paper") : "text-muted group-hover:bg-hair/70 group-hover:text-ink"
                    }`}
                  >
                    <PageGlyph page={p.data} className={pinned ? "" : "shrink-0"} />
                    {!pinned && (
                      <>
                        <span className="min-w-0 flex-1 truncate group-focus-visible:underline">{name}</span>
                        <button
                          type="button"
                          tabIndex={-1}
                          aria-label={`Close ${name}`}
                          title="Close (Alt W)"
                          onClick={(e) => {
                            e.stopPropagation();
                            dispatch({ type: "close", group: leaf.id, page: id });
                          }}
                          onDoubleClick={(e) => e.stopPropagation()}
                          className={`grid size-5 shrink-0 place-items-center pointer-coarse:size-8 ${on ? "hover:bg-paper hover:text-ink" : "opacity-0 hover:bg-ink hover:text-paper group-hover:opacity-100 pointer-coarse:opacity-100"}`}
                        >
                          <Icon name="x" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
            <span data-fill="1" className="h-full min-w-6 flex-1" />
          </div>
          <div className="flex shrink-0 items-center gap-1 pr-2">
            <BarButton
              icon="plus"
              label="New page (Alt N)"
              onClick={() => {
                dispatch({ type: "focus", group: leaf.id });
                ctx.onNewPage();
              }}
            />
            {/* the split buttons give way to the More menu in narrow panes */}
            <span className="hidden gap-1 @md:flex">
              <BarButton icon="split-right" label={`Split right (${modKey} \\)`} disabled={!leaf.active || !canSplit} onClick={() => split("right")} />
              <BarButton icon="split-down" label={`Split down (${modKey} Shift \\)`} disabled={!leaf.active || !canSplit} onClick={() => split("bottom")} />
            </span>
            <BarButton icon="more" label="Layout and page options" onClick={moreMenu} />
          </div>
        </div>
      )}

      <div
        className="relative min-h-0 flex-1"
        onDragOver={(e) => (!active || isPdfPage(active.data)) && dragHas(e, "Files") && e.preventDefault()}
        onDrop={(e) => {
          if ((active && !isPdfPage(active.data)) || !e.dataTransfer.files.length) return;
          e.preventDefault();
          ctx.onImportFiles(Array.from(e.dataTransfer.files));
        }}
        onDragOverCapture={overBody}
        onDropCapture={dropOnBody}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setZone(null);
        }}
      >
        <div className="note-scroll h-full overflow-y-auto">
          {active ? (
            isPdfPage(active.data) ? (
              <Suspense fallback={<div className="grid h-full min-h-[40dvh] place-items-center font-mono text-[12px] text-muted">Opening the reader…</div>}>
                <PdfReader key={`${leaf.id}:${active.id}`} page={active} files={ctx.files} onChange={(patch) => ctx.onEdit(active.id, patch)} />
              </Suspense>
            ) : isCanvas(active.data) ? (
              <Canvas
                key={`${leaf.id}:${active.id}`}
                page={active}
                images={ctx.images}
                saveImage={ctx.saveImage}
                exportDrawing={ctx.exportDrawing}
                files={ctx.files}
                saveFile={ctx.saveFile}
                onOpenPdf={ctx.onOpenPdf}
                usedIn={backlinks(ctx.pages.values(), active.id)}
                onOpenPage={(id) => dispatch({ type: "open", page: id })}
                onChange={(patch) => ctx.onEdit(active.id, patch)}
              />
            ) : (
              <Editor
                key={`${leaf.id}:${active.id}`}
                page={active}
                drawings={{
                  pages: ctx.pages,
                  images: ctx.images,
                  files: ctx.files,
                  addFile: ctx.saveFile,
                  openPdf: ctx.onOpenPdf,
                  open: (id) => dispatch({ type: "open", page: id }),
                  create: ctx.createDrawing,
                  createPage: ctx.createPage,
                }}
                onChange={(patch) => ctx.onEdit(active.id, patch)}
                focusMode={ctx.focusMode}
                onToggleFocus={ctx.onToggleFocus}
              />
            )
          ) : (
            <HomeStart ctx={ctx} />
          )}
        </div>
        {zone && <div aria-hidden className={`enter-fade pointer-events-none absolute z-30 border-2 border-dashed border-ink bg-ink/10 ${ZONE_BOX[zone]}`} />}
      </div>
      {cm.menu}
    </section>
  );
}

/** The page you land on with no tab open: recent pages to pick up, or the first-page welcome. */
function HomeStart({ ctx }: { ctx: GroupCtx }) {
  const recent = [...ctx.pages.values()].sort((a, b) => b.data.updated - a.data.updated).slice(0, 3);
  const newRow = (
    <div className="flex flex-wrap justify-center gap-2 text-ink">
      <button className="action primary min-h-9 px-4" onClick={ctx.onNewPage}>
        Blank note
      </button>
      <button className="action min-h-9 px-4" onClick={ctx.onNewCanvas}>
        New drawing
      </button>
      <button className="action min-h-9 px-4" onClick={() => ctx.library("New")}>
        Templates &amp; import
      </button>
    </div>
  );
  if (!recent.length) {
    return (
      <div className="notes-welcome relative flex h-full min-h-[520px] items-center justify-center overflow-hidden px-6 py-12 text-muted">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-80 [background-image:radial-gradient(var(--color-hair)_1px,transparent_1.2px)] [background-size:16px_16px] [mask-image:radial-gradient(ellipse_at_center,black,transparent_74%)]"
        />
        <div className="relative flex w-full max-w-[540px] flex-col items-center text-center">
          <span className="welcome-symbol" aria-hidden="true">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h4"/></svg>
          </span>
          <p className="mb-2.5 font-mono text-[11px] uppercase tracking-[0.16em] text-muted">Notes · a fresh page</p>
          <h2 className="text-[28px] font-semibold leading-[1.1] tracking-[-0.035em] text-ink max-md:text-[24px]">What would you like to create?</h2>
          <p className="mt-3 max-w-[400px] text-[14.5px] leading-[1.65] text-muted">
            Start with a blank note, sketch it out on a drawing, or bring in a PDF. Everything stays encrypted in this browser.
          </p>
          <div className="mt-6">{newRow}</div>
        </div>
      </div>
    );
  }
  const folderName = (id: string) => ctx.folders.find((f) => f.id === id)?.data.name;
  return (
    <div className="relative flex min-h-full items-start justify-center overflow-hidden px-5 py-10 text-muted sm:px-8 sm:py-14">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-70 [background-image:radial-gradient(var(--color-hair)_1px,transparent_1.2px)] [background-size:16px_16px] [mask-image:radial-gradient(ellipse_at_top,black,transparent_75%)]"
      />
      <div className="relative flex w-full max-w-[860px] flex-col text-ink">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="mb-1.5 font-mono text-[11px] uppercase tracking-[0.16em] text-muted">Notes · your desk</p>
            <h2 className="text-[26px] font-semibold leading-[1.1] tracking-[-0.03em] max-md:text-[22px]">Continue where you left off</h2>
          </div>
          <button className="text-[13px] text-muted underline decoration-hair decoration-2 underline-offset-4 hover:text-ink hover:decoration-ink" onClick={() => ctx.library("Recently opened")}>
            All pages
          </button>
        </div>
        <div className="continue-grid">
          {recent.map((p) => (
            <button
              key={p.id}
              type="button"
              className="continue-card"
              data-kind={isCanvas(p.data) ? "canvas" : "text"}
              onClick={() => dispatchOpen(ctx, p.id)}
              title={p.data.title || "Untitled"}
            >
              <span className="flex items-center gap-2">
                <PageGlyph page={p.data} size={16} />
                <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{p.data.title || "Untitled"}</span>
                {p.data.starred && <span aria-hidden className="text-[12px]">★</span>}
              </span>
              <span className="cc-preview">
                {isCanvas(p.data) ? <DrawingThumb page={p.data} images={ctx.images} /> : excerptOf(p.data, 140) || "Empty page"}
              </span>
              <span className="flex items-center gap-2 font-mono text-[10.5px] text-muted">
                <span className="truncate">{folderName(p.data.notebook) ?? "Top level"}</span>
                <span className="ml-auto shrink-0">{whenLabel(p.data.updated)}</span>
              </span>
            </button>
          ))}
        </div>
        <div className="mt-7 flex flex-col items-center gap-2 border-t border-hair pt-6 text-center">
          <p className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-muted">Start something new</p>
          {newRow}
        </div>
      </div>
    </div>
  );
}

function dispatchOpen(ctx: GroupCtx, id: string) {
  ctx.dispatch({ type: "open", page: id });
}

function flat(w: Workspace): string[] {
  const out: string[] = [];
  const walk = (n: Workspace["root"]) => (n.kind === "leaf" ? out.push(n.id) : n.children.forEach(walk));
  walk(w.root);
  return out;
}
