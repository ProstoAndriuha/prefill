import { BrowserIcon, BrowserNavIcon } from "./BrowserIcons";
import { FolderTreeBranch } from "./FolderTreeBranch";
import { Icon, type IconName } from "../icons";
import { formatBytes } from "../format";
import { ChevronIcon } from "./bits";

import type { SuiteModel } from "./useSuiteController";

export function SuiteSidebar({ model }: { model: SuiteModel }) {
  const {
    onLogout,
    app,
    labelFor,
    phone,
    view,
    folder,
    menu,
    toggle,
    newMenu,
    setNewMenu,
    newMenuRef,
    setSettings,
    setStorageOpen,
    dupGroups,
    expandedFolders,
    used,
    limit,
    home,
    folders,
    foldersByParent,
    toggleFolderExpand,
    dupIds,
    account,
    folderDropProps,
    newMenuOptions,
    SMART_FOLDERS,
  } = model;
  return (
<>
{view !== "Home" && (
          <aside className={"rail " + (menu ? "expanded" : "")}>
            <button type="button" className="rail-close mobile" aria-label="Close menu" onClick={() => toggle(false)}>
              <Icon name="x" />
              <span>Close</span>
            </button>
              <div ref={newMenuRef} data-new-menu className="browser-new-wrap" onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setNewMenu(false); }}>
                <button className="solid browser-new" type="button" aria-expanded={newMenu} onClick={() => { if (phone) { toggle(false); setNewMenu(true); } else setNewMenu((v) => !v); }}>
                  <BrowserIcon name="plus" /> New
                </button>
                {!phone && newMenu && newMenuOptions}
              </div>
            <nav aria-label="Library">
              {((app === "drive"
                ? ([
                    ["My files", "file"],
                    ["Attachments", "archive"],
                    ["Recent", "undo"],
                    ["Starred", "pin"],
                    ["Trash", "trash"],
                  ] as [string, IconName][])
                : ([
                    ["My files", "file"],
                    ["Recent", "undo"],
                    ["Starred", "pin"],
                    ["Trash", "trash"],
                  ] as [string, IconName][])) as [string, IconName][]).map(([v, icon]) => (
                <button
                  key={v}
                  className="suite-nav-item"
                  data-on={view === v && !folder}
                  aria-current={view === v && !folder ? "page" : undefined}
                  {...(v === "My files" && app === "drive" ? folderDropProps("") : {})}
                  onClick={() => {
                    home("", v);
                    toggle(false);
                  }}
                >
                  <BrowserNavIcon name={icon} />
                  {labelFor(v)}
                </button>
              ))}
            </nav>
            {app === "drive" && (
              <div className="folders smart-folders">
                <small>SMART FOLDERS</small>
                {SMART_FOLDERS.map(([v, icon]) => (
                  <button
                    key={v}
                    className="suite-nav-item"
                    aria-current={view === v ? "page" : undefined}
                    data-on={view === v}
                    onClick={() => {
                      home("", v);
                      toggle(false);
                    }}
                  >
                    <BrowserNavIcon name={icon} />
                    {v}
                    {v === "Duplicates" && dupGroups ? <span className="rail-count">{dupIds.size}</span> : null}
                  </button>
                ))}
              </div>
            )}
            {app === "drive" && folders.length > 0 && (
              <div className="folders">
                <small>FOLDERS</small>
                <div className="folder-tree" role="tree" aria-label="Folders">
                  <FolderTreeBranch
                    parentId=""
                    depth={0}
                    foldersByParent={foldersByParent}
                    expandedFolders={expandedFolders}
                    activeFolder={folder}
                    onToggle={toggleFolderExpand}
                    onOpen={(id) => {
                      home(id);
                      toggle(false);
                    }}
                    dropProps={folderDropProps}
                  />
                </div>
              </div>
            )}
            <button className="quota" onClick={() => (toggle(false), setStorageOpen(true))} title="See what uses your storage">
              <small>ACCOUNT STORAGE</small>
              <div>
                <i style={{ width: Math.min(100, (100 * used) / limit) + "%" }} />
              </div>
              {formatBytes(used)} of {formatBytes(limit)} <ChevronIcon dir="right" size={11} />
            </button>
            <div className="rail-actions">
              <button onClick={() => account(() => setSettings(true))}>Settings</button>
              <button onClick={() => account(onLogout)}>Sign out</button>
            </div>
          </aside>
          )}
</>
  );
}
