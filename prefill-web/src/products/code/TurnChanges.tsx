import { recordedChanges, type TurnChange } from "./diffStats";
import { FileReference } from "./ResponsePrimitives";
import { DiffViewer } from "./DiffViewer";

export const TurnChanges = memo(function TurnChanges({ changes, patches = [] }: { changes: TurnChange[]; patches?: string[] }) {
  const [previewOpen, setPreviewOpen] = useState(false);
  if (!changes.length && !patches.length) return null;
  const additions = changes.reduce((sum, change) => sum + change.additions, 0);
  const deletions = changes.reduce((sum, change) => sum + change.deletions, 0);
  return <details className="code-turn-changes">
    <summary>
      <span>{changes.length} changed {changes.length === 1 ? "file" : "files"}</span>
      {changes.every(c => !c.countsUnknown) && <span className="code-change-counts"><span className="code-add-count">+{additions}</span><span className="code-del-count">−{deletions}</span></span>}
    </summary>
    <ul>{changes.map((change) => <li key={change.path}>
      <span className="code-change-path"><FileReference path={change.path} titlePrefix="Open in workspace review" /></span>
      {!change.countsUnknown && <span className="code-change-counts"><span className="code-add-count">+{change.additions}</span><span className="code-del-count">−{change.deletions}</span></span>}
    </li>)}</ul>
    {!!patches.length && <details className="response-turn-preview" onToggle={(event) => setPreviewOpen(event.currentTarget.open)}>
      <summary>Preview this turn’s patches</summary>
      <p>Recorded edit output for this turn. File links above open the current workspace review.</p>
      {previewOpen && patches.map((patch, index) => <DiffViewer key={index} text={patch} />)}
    </details>}
  </details>;
});

export function WorkspaceChanges({ diff, onReview }: {
  diff: import("./api").GitDiffResult;
  onReview: () => void;
}) {
  const parsed = recordedChanges([{ title: "workspace patch", status: "ok", body: diff.diff ?? "" }]);
  const byPath = new Map(parsed.map((file) => [file.path, file]));
  const paths = Array.from(new Set([...(diff.files ?? []).map((file) => file.path), ...parsed.map((file) => file.path)]));
  if (!paths.length) return null;
  const complete = paths.every((path) => byPath.has(path));
  const additions = parsed.reduce((sum, file) => sum + file.additions, 0);
  const deletions = parsed.reduce((sum, file) => sum + file.deletions, 0);
  return <section className="code-workspace-changes" aria-label="Tracked workspace changes">
    <details className="code-turn-changes">
      <summary>
        <span>Tracked workspace changes</span>
        <span className="code-workspace-file-count">{paths.length} {paths.length === 1 ? "file" : "files"}</span>
        {complete && <span className="code-change-counts"><span className="code-add-count">+{additions}</span><span className="code-del-count">−{deletions}</span></span>}
      </summary>
      <ul>{paths.map((path) => {
        const file = byPath.get(path);
        return <li key={path}>
          <span className="code-change-path"><FileReference path={path} titlePrefix="Open in workspace review" /></span>
          {file ? <span className="code-change-counts"><span className="code-add-count">+{file.additions}</span><span className="code-del-count">−{file.deletions}</span></span> : <span>Counts unavailable</span>}
        </li>;
      })}</ul>
    </details>
    <button type="button" className="code-turn-action" onClick={onReview}>Open review</button>
  </section>;
}
import { memo, useState } from "react";
