import { HomeStart } from "./group-tools";
import { AppMenuButton } from "../AppRail";
import { Logo } from "../ui";

import { Suspense } from "react";
import { type MenuItem } from "../ContextMenu";
import { Icon } from "../icons";
import { TYPE_TAB, dragHas, dragging } from "../notes/dnd";

import { modKey } from "../platform";
import { Editor } from "./Editor";
import { Canvas } from "./Canvas";

import { isCanvas, isPdfPage } from "../notes/page";
import { backlinks } from "../notes/links";
import { PageGlyph } from "./PageBits";
import { PdfReader, ZONE_BOX, BarButton } from "./group-tools";
import type { useGroupController } from "./useGroupController";

export function GroupView({ c }: { c: ReturnType<typeof useGroupController> }) {
  const {
    active,
    canSplit,
    cm,
    compact,
    ctx,
    dispatch,
    dropOnBody,
    dropOnTabs,
    focused,
    index,
    leaf,
    moreMenu,
    overBody,
    overTabs,
    pages,
    path,
    setTabDrop,
    setZone,
    split,
    strip,
    tabDrop,
    tabKeys,
    tabMenu,
    tabs,
    ws,
    zone,
  } = c;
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
