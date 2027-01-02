import { RepoPicker } from "./RepoPicker";
import { ModelPicker } from "./ModelPicker";
import { validRepoName } from "./repoNames";
import "./code.css";
export function CodeNewThreadDialog({ c }: { c: ReturnType<typeof import("./useCodeController").useCodeController> }) {
 const {
    repos,
    providers,
    error,
    showNewModal,
    setShowNewModal,
    newWeight,
    setNewWeight,
    maxWeight,
    diskUsage,
    retentionHours,
    temporaryWorkspace,
    setTemporaryWorkspace,
    newRepoSlug,
    setNewRepoSlug,
    newBranch,
    setNewBranch,
    newProvider,
    setNewProvider,
    newModel,
    setNewModel,
    newEffort,
    setNewEffort,
    newPrompt,
    setNewPrompt,
    newTitle,
    setNewTitle,
    creating,
    modalRef,
    openDiskRecovery,
    handleCreateThread,
  } = c;
 return (<>{showNewModal && (
          <div className="code-modal-backdrop" onClick={() => setShowNewModal(false)}>
            <div className="code-modal" ref={modalRef} role="dialog" aria-modal="true" aria-labelledby="code-new-thread-title" onClick={(e) => e.stopPropagation()}>
              <h2 id="code-new-thread-title">New coding thread</h2>
              <p className="code-modal-description">Choose a workspace and model for your coding task.</p>
              <label className="code-field-label">
                Thread title <span>(optional)</span>
                <input className="code-input" value={newTitle} maxLength={100} onChange={(e) => setNewTitle(e.target.value)} placeholder="Auto-generated from your first prompt" />
              </label>
              <div className="code-new-repo-fields">
                <div className="code-field-label">
                  <div>GitHub repository</div>
                  <div>
                    <RepoPicker repos={repos} value={newRepoSlug} onChange={(name, repo) => {
                      setNewRepoSlug(name);
                      if (repo) setNewBranch(repo.default_branch || "main");
                    }} />
                  </div>
                </div>
                <label className="code-field-label">
                  Base branch
                  <input
                    className="code-input"
                    placeholder="main"
                    value={newBranch}
                    onChange={(e) => setNewBranch(e.target.value)}
                  />
                </label>
              </div>
                <label className="code-field-label">
                  Cloud machine
                  <select className="code-select" value={newWeight} onChange={(e) => setNewWeight(Number(e.target.value))}>
                    {[1, 2, 4].filter((weight) => weight <= maxWeight).map((weight) => (
                      <option key={weight} value={weight}>
                        {weight * 2} vCPU · {weight * 4} GB RAM · {weight}× compute
                      </option>
                    ))}
                  </select>
                  <small>Machine size stays fixed while its disk is retained.</small>
                  {diskUsage && <small>{diskUsage.used} of {diskUsage.limit} cloud workspace slots used. Sleeping workspaces count toward this limit.</small>}
                </label>
              {diskUsage && diskUsage.used > 0 && (
                <button type="button" className="code-btn" onClick={() => void openDiskRecovery()}>Manage cloud workspaces</button>
              )}
                <label className="code-file-chip">
                  <input type="checkbox" checked={temporaryWorkspace} onChange={(e) => setTemporaryWorkspace(e.target.checked)} />
                  Automatically clean up after {retentionHours / 24} days asleep
                </label>
              {temporaryWorkspace && (
                <small>Cleanup permanently deletes workspace files, including unpushed changes. Thread history is kept.</small>
              )}
              <ModelPicker
                value={{ provider: newProvider, model: newModel, effort: newEffort }}
                providers={providers}
                onChange={({ provider, model, effort }) => {
                  setNewProvider(provider);
                  setNewModel(model);
                  setNewEffort(effort);
                }}
              />
              <textarea
                className="code-textarea"
                placeholder="Initial task prompt (optional)"
                value={newPrompt}
                onChange={(e) => setNewPrompt(e.target.value)}
              />
              {error && <div role="alert">{error}</div>}
              <div className="code-row code-new-thread-actions" style={{ justifyContent: "flex-end" }}>
                <button type="button" className="code-btn" onClick={() => setShowNewModal(false)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="code-btn primary"
                  disabled={creating || !newModel.trim() || (!!newRepoSlug.trim() && !validRepoName(newRepoSlug))}
                  onClick={() => void handleCreateThread()}
                >
                  {creating ? "Starting..." : "Start thread"}
                </button>
              </div>
            </div>
          </div>
        )}</>);
}
