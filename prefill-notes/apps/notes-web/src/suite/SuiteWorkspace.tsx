import { BrowserNavIcon } from "./BrowserIcons";
import { SuiteSidebar } from "./SuiteSidebar";
import { SuiteLibrary } from "./SuiteLibrary";
import type { SuiteModel } from "./useSuiteController";

export function SuiteWorkspace({ model }: { model: SuiteModel }) {
  const {
    app,
    labelFor,
    phone,
    view,
    folder,
    search,
    checked,
    menu,
    toggle,
    home,
  } = model;
  return (
<div className="workspace">
          {menu && view !== "Home" && <button type="button" className="rail-scrim" aria-label="Close menu" onClick={() => toggle(false)} />}
          <SuiteSidebar model={model} />
          <SuiteLibrary model={model} />
          {phone && view !== "Home" && !checked.size && (
            <nav className="library-tabs" aria-label="Library shortcuts">
              {(["My files", "Recent", "Starred", "Trash"] as const).map((v, i) => (
                <button type="button" key={v} aria-label={labelFor(v)} aria-current={view === v && !folder && !search ? "page" : undefined} onClick={() => home("", v)}>
                  <BrowserNavIcon name={([ "file", "undo", "pin", "trash" ] as const)[i]} />
                  {v === "My files" ? (app === "drive" ? "Files" : app === "docs" ? "Docs" : "Sheets") : v}
                </button>
              ))}
            </nav>
          )}

        </div>
  );
}
