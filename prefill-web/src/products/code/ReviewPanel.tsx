import { useMemo, useState } from "react";
import type { GitDiffResult } from "./api";
import { CopyButton } from "./ResponsePrimitives";

interface ParsedFileDiff {
  path: string;
  additions: number;
  deletions: number;
  lines: string[];
}

interface ReviewComment {
  id: string;
  file: string;
  linePreview: string;
  body: string;
}

function parseUnifiedDiff(raw: string): ParsedFileDiff[] {
  if (!raw.trim()) return [];
  const chunks = raw.split(/^diff --git /m).filter(Boolean);
  return chunks.map((chunk) => {
    const lines = chunk.split("\n");
    const header = lines[0] ?? "";
    const pathMatch = header.match(/b\/(.+)$/);
    const path = pathMatch ? pathMatch[1] : header.trim() || "unknown";
    let additions = 0;
    let deletions = 0;
    for (const l of lines) {
      if (l.startsWith("+") && !l.startsWith("+++")) additions++;
      else if (l.startsWith("-") && !l.startsWith("---")) deletions++;
    }
    return { path, additions, deletions, lines };
  });
}

export function ReviewPanel({
  diff,
  loading,
  error,
  onRefresh,
  onSendReview,
}: {
  diff: GitDiffResult | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onSendReview: (prompt: string) => Promise<boolean>;
}) {
  const files = useMemo(() => parseUnifiedDiff(diff?.diff ?? ""), [diff]);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [focusedLine, setFocusedLine] = useState(0);
  const [comments, setComments] = useState<ReviewComment[]>([]);
  const [draftTarget, setDraftTarget] = useState<{ file: string; line: string } | null>(null);
  const [draftText, setDraftText] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const activeFile = files.find((f) => f.path === selectedFile) ?? files[0] ?? null;

  function addComment() {
    if (!draftTarget || !draftText.trim()) return;
    setComments((prev) => [
      ...prev,
      {
        id: `${Date.now()}-${Math.random()}`,
        file: draftTarget.file,
        linePreview: draftTarget.line.slice(0, 100),
        body: draftText.trim(),
      },
    ]);
    setDraftTarget(null);
    setDraftText("");
  }

  async function submitReview() {
    if (comments.length === 0 || submitting) return;
    const formatted = [
      "Please address these code review comments:",
      ...comments.map(
        (c, i) => `${i + 1}. File \`${c.file}\` (near \`${c.linePreview}\`): ${c.body}`,
      ),
    ].join("\n");
    setSubmitting(true);
    try {
      if (await onSendReview(formatted)) setComments([]);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="code-review-wrap">
      <div className="code-review-toolbar">
        <span style={{ fontSize: 12, color: "var(--color-muted)" }}>
          {!diff ? "Diff unavailable" : files.length ? `${files.length} tracked file${files.length === 1 ? "" : "s"}` : "No tracked changes"}
        </span>
        <div className="code-row">
          <button type="button" className="code-btn" onClick={onRefresh} disabled={loading}>
            {loading ? "Connecting and refreshing…" : "Refresh Diff"}
          </button>
          {comments.length > 0 && (
            <button type="button" className="code-btn primary" onClick={submitReview} disabled={submitting}>
              Send Review ({comments.length})
            </button>
          )}
        </div>
      </div>
      {error && <div className="code-review-error" role="alert">{error}</div>}
      {loading && <div className="code-review-loading" role="status">Preparing the workspace diff…</div>}

      {files.length > 0 && (
        <div className="code-file-strip">
          {files.map((f) => (
            <button
              key={f.path}
              type="button"
              className={`code-file-chip${activeFile?.path === f.path ? " is-active" : ""}`}
              aria-pressed={activeFile?.path === f.path}
              onClick={() => { setSelectedFile(f.path); setFocusedLine(0); }}
            >
              <span>{f.path}</span>
              <span className="diff-add-txt">+{f.additions}</span>
              <span className="diff-del-txt">-{f.deletions}</span>
            </button>
          ))}
        </div>
      )}

      {draftTarget && (
        <div className="code-review-draft">
          <div style={{ fontSize: 11, color: "var(--color-muted)", marginBottom: 4 }}>
            Comment on <code>{draftTarget.file}</code>: <code>{draftTarget.line.slice(0, 60)}</code>
          </div>
          <div className="code-row">
            <input
              className="code-input"
              aria-label="Review comment"
              placeholder="Describe the change you want ruy to make..."
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") addComment();
              }}
              autoFocus
            />
            <button type="button" className="code-btn primary" onClick={addComment}>
              Add
            </button>
            <button type="button" className="code-btn" onClick={() => setDraftTarget(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {comments.length > 0 && (
        <div className="code-review-queue">
          {comments.map((c) => (
            <div key={c.id} className="code-review-note">
              <span>
                <strong>{c.file}</strong>: {c.body}
              </span>
              <button
                type="button"
                className="code-mini-btn"
                aria-label={`Remove review comment for ${c.file}`}
                onClick={() => setComments((prev) => prev.filter((x) => x.id !== c.id))}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}

      {activeFile && <div className="response-review-actions"><span>Use arrow keys to move between diff lines.</span><CopyButton text={activeFile.lines.join("\n")} label="Copy diff" /></div>}
      <div className="code-diff-body response-review-diff">
        {!activeFile ? (
          <div style={{ color: "var(--color-muted)", whiteSpace: "normal", lineHeight: 1.55 }}>
            {!diff
              ? "The workspace diff is unavailable. Connect the runner and refresh to inspect changes."
              : diff.files?.length
                ? "Tracked changes exist, but no textual diff is available."
                : "No tracked changes against the base. Untracked files are excluded."}
          </div>
        ) : (
          activeFile.lines.map((line, i) => (
            <button
              type="button"
              key={i}
              tabIndex={i === Math.min(focusedLine, activeFile.lines.length - 1) ? 0 : -1}
              aria-label={`Diff line ${i + 1}: ${line || "blank"}. Add review comment`}
              onFocus={() => setFocusedLine(i)}
              onKeyDown={(event) => {
                const next = event.key === "ArrowDown" ? Math.min(i + 1, activeFile.lines.length - 1)
                  : event.key === "ArrowUp" ? Math.max(i - 1, 0)
                  : event.key === "Home" ? 0 : event.key === "End" ? activeFile.lines.length - 1 : null;
                if (next === null) return;
                event.preventDefault();
                setFocusedLine(next);
                const lines = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>("button.code-diff-line");
                lines?.[next]?.focus();
              }}
              onClick={() => setDraftTarget({ file: activeFile.path, line })}
              className={`code-diff-line${
                line.startsWith("+") && !line.startsWith("+++")
                  ? " diff-add"
                  : line.startsWith("-") && !line.startsWith("---")
                    ? " diff-del"
                    : ""
              }`}
            >
              {line || "\u00a0"}
            </button>
          ))
        )}
      </div>
    </div>
  );
}
