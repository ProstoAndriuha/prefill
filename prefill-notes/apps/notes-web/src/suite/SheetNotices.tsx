

import type { SheetEditorContext } from "./sheet-context";

export function SheetNotices({ ctx }: { ctx: SheetEditorContext }) {
  const { phone, setMenu, mobileView, setMobileView, fit, setFormatOpen, renaming, setRenaming, openVisualize, similar, toggleFit, renameSheet } = ctx;
  return (
    <>

{similar.length > 0 && (
        <div className="sheet-warning" role="status">
          <span>
            ⚠ {similar.map((g) => g.map((x) => `“${x.name}”`).join(" and ")).join("; ")} look alike. Rename one so it is clear which is which.
          </span>
          {renaming ? (
            <span className="sheet-rename">
              <input
                autoFocus
                aria-label="New sheet name"
                value={renaming.value}
                onChange={(e) => setRenaming({ ...renaming, value: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Enter") renameSheet();
                  if (e.key === "Escape") setRenaming(null);
                }}
              />
              <button type="button" onClick={renameSheet}>Rename</button>
              <button type="button" onClick={() => setRenaming(null)}>Cancel</button>
            </span>
          ) : (
            <button type="button" onClick={() => setRenaming({ index: similar[0][0].index, value: similar[0][0].name.replace(/\s+/g, " ").trim() })}>
              Rename {similar[0][0].name}…
            </button>
          )}
        </div>
      )}
{(phone || mobileView !== "grid") && (
        <div className="sheet-mobile-bar" role="tablist" aria-label="Spreadsheet view">
          {(["grid", "records", "form"] as const).map((v) => (
            <button key={v} type="button" role="tab" aria-selected={mobileView === v} onClick={() => { setFormatOpen(false); setMenu(null); setMobileView(v); }}>
              {v === "grid" ? "Grid" : v === "records" ? "Records" : "Form"}
            </button>
          ))}
          <span className="ml-auto" />
          {mobileView === "grid" && (
            <>
              <button type="button" className="sheet-mobile-fit" onClick={toggleFit} aria-pressed={fit}>
                Fit
              </button>
              <button type="button" className="sheet-mobile-viz" onClick={openVisualize}>
                ▥ Visualize
              </button>
            </>
          )}
        </div>
      )}
    </>
  );
}
