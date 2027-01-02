import { ShellFooter } from "./ShellFooter";
import { ShellCapture } from "./ShellCapture";
import { ShellLibrary } from "./ShellLibrary";

import { type CSSProperties } from "react";

import { AppRail } from "../AppRail";

import { Sash } from "../Sash";
import { Icon } from "../icons";

import { Loading } from "../ui";

import { Palette } from "./Palette";
import { Sidebar } from "./Sidebar";
import { Settings } from "./Settings";
import { Workspace } from "./Workspace";
import { SIDEBAR_MIN, SIDEBAR_MAX, SIDEBAR_DEFAULT, clampSidebar } from "./shell-tools";
import type { useShellController } from "./useShellController";

export function ShellView({ c }: { c: ReturnType<typeof useShellController> }) {
  const {
    me,
    onOpenSecurity,
    notes,
    ws,
    dispatch,
    sidebar,
    setSidebar,
    setLibrary,
    undo,
    setUndo,
    importDest,
    palette,
    setPalette,
    settingsOpen,
    setSettingsOpen,
    paletteNew,
    focus,
    setFocus,
    importInput,
    reveal,
    body,
    liveWidth,
    cm,
    phone,
    phoneView,
    showList,
    pagesById,
    activeId,
    page,
    open,
    openSide,
    newPage,
    newCanvas,
    toggleSidebar,
    showInSidebar,
    logout,
    exportPage,
    openPdf,
    exportAll,
    fileSave,
    setFileSave,
    exportDrawing,
    downloadFiles,
    importFiles,
    openSettings,
    commands,
    pageActions,
  } = c;
  if (notes.status === "loading") return <Loading label="Decrypting your notes" />;
  if (notes.status === "error") {
    return (
      <main className="grid min-h-dvh place-items-center px-4 text-center text-[14.5px]">
        <div>
          <p>{notes.error ?? "Couldn't load your notes."}</p>
          <button onClick={notes.retry} className="mt-3 font-medium underline decoration-hair decoration-2 underline-offset-4 hover:decoration-ink">
            Try again
          </button>
        </div>
      </main>
    );
  }

  if (settingsOpen) {
    return (
      <Settings
        me={me}
        onBack={() => setSettingsOpen(false)}
        onAccount={(section) => {
          setSettingsOpen(false);
          onOpenSecurity(section);
        }}
        onExportAll={exportAll}
        onDownloadFiles={downloadFiles}
        onLogout={logout}
      />
    );
  }

  return (
    <div className={`${!(focus && page) ? "app-rail-offset" : ""} enter-fade flex h-dvh flex-col pr-[env(safe-area-inset-right)]`}>
      {!(focus && page) && (
        <AppRail
          current="notes"
          onSearch={() => setPalette(true)}
          onSettings={openSettings}
          onAccount={() => onOpenSecurity()}
          accountInitial={me.user.email[0]}
          accountLabel={me.user.email}
        />
      )}
      <div ref={body} style={{ "--sb": `${sidebar.width}px` } as CSSProperties} className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
        {!(focus && page) && (
        <div
          className={`sidebar-shell relative flex min-h-0 flex-col max-md:flex-1 md:shrink-0 ${sidebar.open ? "md:w-[var(--sb)]" : "md:w-0"} ${phoneView === "page" ? "max-md:hidden" : ""}`}
        >
          <div className="flex min-h-0 flex-1 flex-col md:overflow-hidden">
            <div data-open={sidebar.open || phone} className="sidebar-slide flex min-h-0 flex-1 flex-col md:w-[var(--sb)] md:shrink-0">
              <Sidebar
                library={setLibrary}
                search={() => setPalette(true)}
                onSettings={openSettings}
                onDropFiles={(f, folder) => void importFiles(f, folder ?? "")}
                notes={notes}
                activeId={activeId}
                onOpen={open}
                onOpenSide={openSide}
                onExportPage={exportPage}
                reveal={reveal}
                onCollapse={toggleSidebar}
                newFolder={paletteNew}
              />
            </div>
          </div>
          <div className={`absolute inset-y-0 right-0 z-30 hidden ${sidebar.open ? "md:block" : ""}`}>
            <Sash
              vertical
              label="Resize sidebar"
              value={((sidebar.width - SIDEBAR_MIN) / (SIDEBAR_MAX - SIDEBAR_MIN)) * 100}
              onStart={() => (liveWidth.current = sidebar.width)}
              onMove={(d) => {
                liveWidth.current = clampSidebar(sidebar.width + d);
                body.current?.style.setProperty("--sb", `${liveWidth.current}px`);
              }}
              onEnd={() => setSidebar((s) => ({ ...s, width: liveWidth.current }))}
              onNudge={(d) => setSidebar((s) => ({ ...s, width: clampSidebar(s.width + d) }))}
              onReset={() => setSidebar((s) => ({ ...s, width: SIDEBAR_DEFAULT }))}
            />
          </div>
        </div>
        )}
        <main className={`flex min-h-0 min-w-0 flex-1 flex-col ${phoneView === "list" ? "max-md:hidden" : ""} ${focus && page ? "focus-mode" : ""}`}>
          <Workspace
            ctx={{
              library: setLibrary,
              search: () => setPalette(true),
              ws,
              dispatch,
              pages: pagesById,
              folders: notes.notebooks,
              onEdit: (id, patch) => notes.editPage(id, patch),
              onNewPage: newPage,
              onNewCanvas: newCanvas,
              files: notes.files,
              saveFile: notes.createFile,
              onOpenPdf: openPdf,
              onImportFiles: (f) => void importFiles(f),
              createPage: (title) => notes.createPage("", title),
              createDrawing: () => notes.createCanvas("", "Untitled drawing"),
              images: notes.images,
              saveImage: notes.createImage,
              exportDrawing,
              onReveal: showInSidebar,
              onExport: exportPage,
              pageActions: pageActions || undefined,
              sidebarOpen: sidebar.open,
              onToggleSidebar: toggleSidebar,
              phone,
              onBack: showList,
              focusMode: focus,
              onToggleFocus: () => setFocus((f) => !f),
            }}
          />
        </main>
      </div>

      <input
        ref={importInput}
        type="file"
        multiple
        accept=".pdf,application/pdf,.md,.markdown,.txt,text/markdown,text/plain"
        hidden
        aria-label="Import files"
        onChange={(e) => {
          void importFiles(e.target.files, importDest.current);
          importDest.current = "";
        }}
      />
      <ShellLibrary c={c} />
      {undo && notes.trash.some((g) => g.id === undo) && (
        <div
          role="status"
          className="fixed bottom-12 left-1/2 z-40 flex -translate-x-1/2 items-center gap-5 whitespace-nowrap bg-ink px-4 py-3 text-sm text-paper"
        >
          Moved to Trash{" "}
          <button
            className="underline"
            onClick={() => {
              notes.restore(undo);
              setUndo("");
            }}
          >
            Undo
          </button>
        </div>
      )}
      {palette && <Palette pages={notes.pages} folders={notes.notebooks} commands={commands} onOpen={open} onClose={() => setPalette(false)} />}
      <ShellCapture c={c} />

      {!(focus && page) && (
      <ShellFooter c={c} />
      )}
      {fileSave && (
        <div
          role="status"
          className="fixed right-3 bottom-12 z-40 flex max-w-[360px] items-start gap-3 border border-ink bg-paper px-3 py-2 text-[13px] leading-[1.5]"
        >
          <span>{fileSave.note}</span>
          {fileSave.retry && (
            <button type="button" onClick={fileSave.retry} className="underline hover:bg-ink hover:text-paper">Retry</button>
          )}
          {!fileSave.busy && (
            <button type="button" aria-label="Dismiss" onClick={() => setFileSave(null)} className="px-1 text-muted hover:bg-ink hover:text-paper">
              <Icon name="x" />
            </button>
          )}
        </div>
      )}
      {cm.menu}
    </div>
  );

}
