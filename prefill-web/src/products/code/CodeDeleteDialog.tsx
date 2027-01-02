import "./code.css";
export function CodeDeleteDialog({ c }: { c: ReturnType<typeof import("./useCodeController").useCodeController> }) {
 const {
    deleteTarget,
    setDeleteTarget,
    deleteBusy,
    deleteError,
    confirmDelete,
  } = c;
 return (<>{deleteTarget && (
          <div className="code-modal-backdrop">
            <div className="code-modal" role="dialog" aria-modal="true" data-code-action-dialog aria-labelledby="code-delete-title">
              <h2 id="code-delete-title">{deleteTarget.project ? "Delete project?" : "Delete thread?"}</h2>
              <p className="code-modal-description">
                {deleteTarget.project ? `Permanently delete “${deleteTarget.label}”, its saved project settings, and ${deleteTarget.ids.length} thread(s)? GitHub repositories will remain unchanged.` : `Permanently delete “${deleteTarget.label}”?`}
                {" "}Cloud workspaces and uncommitted files will be removed. This cannot be undone.
              </p>
              {deleteError && <p role="alert">{deleteError}</p>}
              <div className="code-row" style={{ justifyContent: "flex-end" }}>
                <button type="button" className="code-btn" disabled={deleteBusy} onClick={() => setDeleteTarget(null)}>Cancel</button>
                <button type="button" className="code-btn code-delete-confirm" disabled={deleteBusy} onClick={() => void confirmDelete()}>{deleteBusy ? "Deleting…" : "Delete permanently"}</button>
              </div>
            </div>
          </div>
        )}</>);
}
