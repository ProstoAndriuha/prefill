import { BrowserIcon } from "./BrowserIcons";
import { handOffTo } from "../cross";
import { modKey } from "../platform";
import type { Item } from "./storage";
import type { PaletteCommand } from "./SuitePalette";
import type { SuiteProps } from "./useSuiteController";
import type { useSuiteState } from "./useSuiteState";
import type { useSuitePersistence } from "./useSuitePersistence";
import type { useSuiteNavigation } from "./useSuiteNavigation";
import type { useSuiteSelection } from "./useSuiteSelection";

type Options = Pick<SuiteProps, "onOpenSecurity"> &
  Pick<ReturnType<typeof useSuiteState>, "setChecked" | "app" | "current" | "setSettings" | "setNewMenu" | "toggle" | "folderInput" | "fileMenu" | "items" | "setFileMenu" | "phone" | "setTitleOpen" | "query" | "search" | "find" | "view" | "pick"> &
  Pick<ReturnType<typeof useSuitePersistence>, "act" | "edit" | "change"> &
  Pick<ReturnType<typeof useSuiteNavigation>, "create" | "home"> &
  Pick<ReturnType<typeof useSuiteSelection>, "trigger">;

export function useSuiteChrome({ setChecked, onOpenSecurity, app, current, setSettings, setNewMenu, toggle, folderInput, fileMenu, items, setFileMenu, phone, setTitleOpen, query, search, find, view, pick, act, edit, change, create, home, trigger }: Options) {
  const paletteCommands: PaletteCommand[] = [
    { id: "note", label: "Create a note", hint: "Notes", run: () => void handOffTo("notes", "/notes/?new=page") },
    { id: "task", label: "Add a task", hint: "Tasks", run: () => void handOffTo("tasks", "/tasks/?new=1") },
    { id: "journal", label: "Write today's journal", hint: "Journal", run: () => void handOffTo("journal") },
    {
      id: "upload",
      label: app === "drive" ? "Upload a file" : `Import ${app === "docs" ? "Markdown" : "CSV or XLSX"}`,
      hint: current ? "Attach to this item" : "Files",
      run: () => trigger(),
    },
    { id: "new-doc", label: "New document", hint: "Docs", run: () => act(() => create("docs")) },
    { id: "new-sheet", label: "New spreadsheet", hint: "Sheets", run: () => act(() => create("sheets")) },
    { id: "new-folder", label: "New folder", hint: "Drive", run: () => act(() => create("folder")) },
    ...(app !== "drive" ? [{ id: "open-drive", label: "Open Drive", hint: "Files", run: () => void handOffTo("drive") }] : []),
    ...(app !== "docs" ? [{ id: "open-docs", label: "Open Docs", hint: "Documents", run: () => void handOffTo("docs") }] : []),
    ...(app !== "sheets" ? [{ id: "open-sheets", label: "Open Sheets", hint: "Spreadsheets", run: () => void handOffTo("sheets") }] : []),
    { id: "settings", label: "Settings", hint: "Appearance & account", run: () => setSettings(true) },
    { id: "account", label: "Account & security", hint: "Plan, devices, keys", run: () => onOpenSecurity() },
  ];
  const paletteOpenItem = (item: Item) => {
    if (item.data.type === "docs" || item.data.type === "sheets") {
      if (item.data.type === app) void edit(item);
      else void handOffTo(item.data.type, "/" + item.data.type + "/#" + item.id);
    } else if (item.data.type === "folder") home(item.id);
    else pick(item.id);
  };

  const primaryLabel = app === "drive" ? "New" : app === "docs" ? "New document" : "New spreadsheet";
  const showFileMenu = (id: string, x: number, y: number) => setFileMenu({
    id, x: Math.max(8, Math.min(x, window.innerWidth - 220)), y: Math.max(8, Math.min(y, window.innerHeight - 360)),
  });
  const menuFor = fileMenu && items.find((i) => i.id === fileMenu.id);
  const newMenuOptions = (
    <div className="browser-new-menu" aria-label="Create or import">
      {app === "drive" && <button type="button" onClick={() => { setNewMenu(false); toggle(false); act(() => create("folder")); }}>New folder</button>}
      {app === "drive" && <button type="button" onClick={() => { setNewMenu(false); toggle(false); trigger(); }}>File upload</button>}
      {app === "drive" && <button type="button" onClick={() => { setNewMenu(false); toggle(false); folderInput.current?.click(); }}>Folder upload</button>}
      {app !== "sheets" && <button type="button" onClick={() => { setNewMenu(false); toggle(false); act(() => create("docs")); }}>Blank document</button>}
      {app !== "docs" && <button type="button" onClick={() => { setNewMenu(false); toggle(false); act(() => create("sheets")); }}>Blank spreadsheet</button>}
      {app !== "drive" && <button type="button" onClick={() => { setNewMenu(false); toggle(false); trigger(); }}>
        Open from computer… <small>{app === "docs" ? "DOCX, ODT, HTML, MD, TXT" : "XLSX, ODS, CSV, TSV"}</small>
      </button>}
      {app !== "drive" && <p className="import-help">Google {app === "docs" ? "Docs" : "Sheets"}: use File → Download → {app === "docs" ? "Microsoft Word (.docx)" : "Microsoft Excel (.xlsx)"}.</p>}
    </div>
  );
  const openHomeItem = (item: Item) => {
    if (item.data.type === "docs" || item.data.type === "sheets") {
      if (item.data.type === app) void edit(item);
      else void handOffTo(item.data.type, "/" + item.data.type + "/#" + item.id);
    } else if (item.data.type === "folder") home(item.id);
    else pick(item.id);
  };
  const currentIsSheet = current?.data.type === "sheets";
  const currentIsDoc = current?.data.type === "docs";

  // The title bar element shared by desktop (editable input) and phone (tappable full title).
  const homeSearch = !current && view === "Home" ? (
    <input ref={query} className="search home-search" aria-label="Search everything" placeholder={`Search everything      ${modKey} K`} value={search} onChange={(e) => find(e.target.value)} />
  ) : null;
  const titleEl = current ? (
    phone ? (
      <button type="button" className="title-btn" onClick={() => setTitleOpen(true)} title={current.data.name} aria-label={`Document title: ${current.data.name}. Tap for details and rename.`}>
        <span>{current.data.name}</span>
        <span aria-hidden className="title-btn-caret">✎</span>
      </button>
    ) : (
      <input aria-label="Title" className="title" value={current.data.name} onChange={(e) => change(current, { ...current.data, name: e.target.value })} />
    )
  ) : (
    <label className="file-search">
      <BrowserIcon name="search" />
      <input ref={query} className="search" type="search" aria-label={`Search ${app === "drive" ? "files" : app === "docs" ? "documents" : "spreadsheets"}`} placeholder={phone ? "Search" : `Search ${app === "drive" ? "files" : app === "docs" ? "documents" : "spreadsheets"}`} value={search} onChange={(e) => { find(e.target.value); setChecked(new Set()); }} />
      {search ? <button type="button" aria-label="Clear search" onClick={() => (find(""), query.current?.focus())}>×</button> : !phone && <kbd>{modKey} K</kbd>}
    </label>
  );

    return { paletteCommands, paletteOpenItem, primaryLabel, showFileMenu, menuFor, newMenuOptions, openHomeItem, currentIsSheet, currentIsDoc, homeSearch, titleEl };
}
