import { Icon } from "../icons";

import { isCanvas } from "../notes/page";
import { childFolders, childPages, type Folder } from "../notes/tree";
import type { Entry, Page } from "../notes/types";

import { DrawingThumb, PageGlyph, excerptOf, whenLabel } from "./PageBits";
import { pad, IconBtn, InlineInput } from "./sidebar-tools";
import type { SidebarProps } from "./useSidebarState";
import type { useSidebarState } from "./useSidebarState";
import type { useSidebarInteractions } from "./useSidebarInteractions";

export function useSidebarRows(previous: SidebarProps
  & ReturnType<typeof useSidebarState>
  & ReturnType<typeof useSidebarInteractions>) {
  const {
    notes,
    activeId,
    onOpen,
    folders,
    pages,
    phone,
    open,
    creating,
    setCreating,
    renaming,
    setRenaming,
    drag,
    over,
    previews,
    cm,
    menuAt,
    showMenu,
    toggle,
    startCreate,
    commitCreate,
    removeFolder,
    removePage,
    dragStart,
    dragEnd,
    dragOver,
    drop,
    pageMenu,
    folderMenu,
    rowKeys,
  } = previous;
  function renderPage(p: Entry<Page>, depth: number, container: string | null) {
    if (renaming === p.id) {
      return (
        <InlineInput
          key={p.id}
          icon={isCanvas(p.data) ? "canvas" : "file"}
          depth={depth}
          label="Page name"
          initial={p.data.title}
          onSubmit={(name) => {
            setRenaming(null);
            if (name.trim()) notes.editPage(p.id, { title: name.trim() });
          }}
          onCancel={() => setRenaming(null)}
        />
      );
    }
    const active = p.id === activeId;
    const title = p.data.title || <span className={active ? "opacity-60" : "text-muted"}>Untitled</span>;
    if (phone) {
      // Phones get a card view: room for a preview, a drawing thumbnail and the last-edited date.
      const excerpt = excerptOf(p.data, 120);
      return (
        <li key={p.id} className="relative px-2 py-1">
          <button
            data-tree-row
            data-page-id={p.id}
            aria-current={active ? "page" : undefined}
            onClick={() => onOpen(p.id)}
            onContextMenu={(e) => showMenu(e, pageMenu(p))}
            className={`mobile-page-card w-full !pr-12 text-left ${active ? "border-ink shadow-[3px_3px_0_var(--brand)]" : ""}`}
          >
            <span className="mpc-top">
              <PageGlyph page={p.data} size={16} />
              <span className="min-w-0 flex-1 truncate text-[14.5px] font-medium">{title}</span>
              <span className="shrink-0 font-mono text-[10.5px] text-muted">{whenLabel(p.data.updated)}</span>
            </span>
            {isCanvas(p.data) ? (
              <span className="mpc-thumb">
                <DrawingThumb page={p.data} images={notes.images} />
              </span>
            ) : (
              excerpt && <span className="mpc-excerpt">{excerpt}</span>
            )}
          </button>
          <button
            className="absolute right-2 top-2 grid size-9 place-items-center text-xs text-muted"
            aria-label={"Options for " + (p.data.title || "Untitled")}
            onClick={(e) => showMenu(e, pageMenu(p))}
          >
            •••
          </button>
        </li>
      );
    }
    const excerpt = previews ? excerptOf(p.data, 64) : "";
    return (
      <li key={p.id} className="side-page flex">
        <button
          data-tree-row
          data-page-id={p.id}
          draggable
          onDragStart={(e) => dragStart(e, "page", p.id, p.data.title || "Untitled")}
          onDragEnd={dragEnd}
          onDragOver={(e) => dragOver(e, container)}
          onDrop={(e) => drop(e, container)}
          aria-current={active ? "page" : undefined}
          onClick={() => onOpen(p.id)}
          onContextMenu={(e) => showMenu(e, pageMenu(p))}
          onKeyDown={rowKeys(
            () => setRenaming(p.id),
            () => void removePage(p),
            (x, y) => ((menuAt.current = { x, y }), cm.at(x, y, pageMenu(p))),
          )}
          style={pad(depth)}
          className={`suite-nav-item flex min-h-8 pointer-coarse:min-h-10 pointer-coarse:text-[15px] min-w-0 flex-1 cursor-grab items-center gap-2 py-1 pr-2 text-left text-[13.5px] active:cursor-grabbing ${drag?.id === p.id ? "opacity-40" : ""} ${active ? "" : "hover:bg-hair/50"}`}
        >
          <PageGlyph page={p.data} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate">{title}</span>
            {excerpt && <span className="sidebar-preview">{excerpt}</span>}
          </span>
        </button>
        <button
          className="flex w-8 shrink-0 items-center justify-center text-xs pointer-coarse:w-11"
          aria-label={"Options for " + (p.data.title || "Untitled")}
          onClick={(e) => showMenu(e, pageMenu(p))}
        >
          •••
        </button>
      </li>
    );
  }

  function renderFolder(f: Folder, depth: number) {
    if (renaming === f.id) {
      return (
        <InlineInput
          key={f.id}
          icon="folder"
          depth={depth}
          label="Folder name"
          initial={f.data.name}
          onSubmit={(name) => {
            setRenaming(null);
            if (name.trim()) notes.renameNotebook(f.id, name.trim());
          }}
          onCancel={() => setRenaming(null)}
        />
      );
    }
    const isOpen = open.has(f.id);
    return (
      <li key={f.id} data-folder-id={f.id} className={over === f.id ? "bg-hair/60 outline-2 -outline-offset-2 outline-ink outline-dashed" : ""}>
        <div
          className={`group flex items-center hover:bg-hair/50 ${drag?.id === f.id ? "opacity-40" : ""}`}
          onDragOver={(e) => dragOver(e, f.id)}
          onDrop={(e) => drop(e, f.id)}
        >
          <button
            data-tree-row
            aria-expanded={isOpen}
            draggable
            onDragStart={(e) => dragStart(e, "folder", f.id, f.data.name)}
            onDragEnd={dragEnd}
            onClick={() => toggle(f.id)}
            onContextMenu={(e) => showMenu(e, folderMenu(f))}
            onKeyDown={rowKeys(() => setRenaming(f.id), () => void removeFolder(f), (x, y) => ((menuAt.current = { x, y }), cm.at(x, y, folderMenu(f))), { id: f.id, open: isOpen })}
            style={pad(depth)}
            className="suite-nav-item flex h-8 pointer-coarse:h-10 min-w-0 flex-1 cursor-grab items-center gap-1.5 pr-1 text-left text-[13.5px] pointer-coarse:text-[15px] active:cursor-grabbing"
          >
            <Icon name={isOpen ? "chevron-down" : "chevron-right"} className="text-muted" />
            <span style={f.data.color ? { color: f.data.color } : undefined} className="reading-folder-icon flex">
              <Icon name="folder" />
            </span>
            {f.data.color && <span aria-hidden className="folder-dot" style={{ background: f.data.color }} />}
            <span className="truncate font-semibold tracking-[-0.01em]">{f.data.name}</span>
          </button>
          <span className="hidden opacity-0 transition-opacity duration-100 group-focus-within:opacity-100 group-hover:opacity-100 md:flex">
            <IconBtn icon="file-plus" label={`New page in ${f.data.name}`} onClick={() => startCreate(f.id, "page")} />
            <IconBtn icon="folder-plus" label={`New folder in ${f.data.name}`} onClick={() => startCreate(f.id, "folder")} />
          </span>
          <button className="flex h-8 w-8 shrink-0 items-center justify-center text-xs pointer-coarse:size-11" aria-label={"Options for " + f.data.name} onClick={(e) => showMenu(e, folderMenu(f))}>
            •••
          </button>
        </div>
        {isOpen && <ul  className="enter [--enter-y:-4px]">{renderChildren(f.id, depth + 1)}</ul>}
      </li>
    );
  }

  function renderChildren(parent: string | null, depth: number) {
    return (
      <>
        {creating && creating.parent === parent && (
          <InlineInput
            icon={creating.kind === "folder" ? "folder" : creating.kind === "canvas" ? "canvas" : "file"}
            depth={depth}
            label={creating.kind === "folder" ? "New folder name" : creating.kind === "canvas" ? "New drawing name" : "New page name"}
            onSubmit={commitCreate}
            onCancel={() => setCreating(null)}
          />
        )}
        {childFolders(folders, parent).map((f) => renderFolder(f, depth))}
        {childPages(pages, folders, parent).map((p) => renderPage(p, depth, parent))}
      </>
    );
  }

  const empty = folders.length === 0 && pages.length === 0 && !creating;

  return {
    renderChildren,
    empty,
  };
}
