import { useMemo, useState } from "react";
import type { GitDiffResult } from "./api";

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
  onRefresh,
  onSendReview,
}: {
  diff: GitDiffResult | null;
  onRefresh: () => void;
  onSendReview: (prompt: string) => void;
}) {
  const files = useMemo(() => parseUnifiedDiff(diff?.diff ?? ""), [diff]);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [comments, setComments] = useState<ReviewComment[]>([]);
  const [draftTarget, setDraftTarget] = useState<{ file: string; line: string } | null>(null);
  const [draftText, setDraftText] = useState("");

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

  function submitReview() {
    if (comments.length === 0) return;
    const formatted = [
      "Please address these code review comments:",
      ...comments.map(
        (c, i) => `${i + 1}. File \`${c.file}\` (near \`${c.linePreview}\`): ${c.body}`,
      ),
    ].join("\n");
    onSendReview(formatted);
    setComments([]);
  }

  return (
    <div className="code-review-wrap">
      <div className="code-review-toolbar">
        <span style={{ fontSize: 12, color: "var(--color-muted)" }}>
          {files.length} changed file{files.length === 1 ? "" : "s"}
        </span>
        <div className="code-row">
          <button type="button" className="code-btn" onClick={onRefresh}>
            Refresh Diff
          </button>
          {comments.length > 0 && (
            <button type="button" className="code-btn primary" onClick={submitReview}>
              Send Review ({comments.length})
            </button>
          )}
        </div>
      </div>

      {files.length > 0 && (
        <div className="code-file-strip">
          {files.map((f) => (
            <button
              key={f.path}
              type="button"
              className={`code-file-chip${activeFile?.path === f.path ? " is-active" : ""}`}
              onClick={() => setSelectedFile(f.path)}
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
                onClick={() => setComments((prev) => prev.filter((x) => x.id !== c.id))}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="code-diff-body">
        {!activeFile ? (
          <div style={{ color: "var(--color-muted)", whiteSpace: "normal", lineHeight: 1.55 }}>
            Click &ldquo;Refresh Diff&rdquo; to inspect working-tree changes. Click any diff line to leave an inline review comment for ruy.
          </div>
        ) : (
          activeFile.lines.map((line, i) => (
            <div
              key={i}
              title="Click to add review comment"
              onClick={() => setDraftTarget({ file: activeFile.path, line })}
              className={`code-diff-line${
                line.startsWith("+") && !line.startsWith("+++")
                  ? " diff-add"
                  : line.startsWith("-") && !line.startsWith("---")
                    ? " diff-del"
                    : ""
              }`}
            >
              {line}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
