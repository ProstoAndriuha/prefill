import { type ReactNode } from "react";
import type { GitDiffResult } from "./api";
import { type DiffAnchor } from "./DiffViewer";
import { pairLines, type DiffFile } from "./diffModel";

import "./diffViewer.css";

export interface Comment extends DiffAnchor { id: string; body: string; endLine?: number; rangeText?: string[] }

export interface Saved { comments: Comment[]; viewed: Record<string, string>; reviewed?: string; baseline?: Record<string,string> }

export interface Draft { anchor: DiffAnchor; id?: string; endLine?: number }

export function readDraft(key: string): { draft: Draft | null; body: string } {
  try { const value = JSON.parse(localStorage.getItem(key + ":draft") || "{}"); return { draft: value.draft ?? null, body: typeof value.body === "string" ? value.body : "" }; } catch { return { draft: null, body: "" }; }
}

export interface ReviewProps {
  diff: GitDiffResult | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onSendReview: (prompt: string) => Promise<boolean>;
  threadId?: string;
  expanded?: boolean;
  target?: { path: string; line?: number; nonce: number };
  reviewerInitial?: string;
  findingKeys?: string[];
  renderFinding?: (anchor: DiffAnchor) => ReactNode;
  findingCounts?: Record<string, number>;
  onProgress?: (viewed: number, total: number) => void;
  summary?: string;
}

export function ExplorerTree({ files, renderFile, prefix = "" }: {
  files: DiffFile[]; renderFile: (file: DiffFile, label: string) => ReactNode; prefix?: string;
}) {
  const folders = new Map<string, DiffFile[]>();
  const entries: ({ folder: string } | { file: DiffFile })[] = [];
  for (const file of files) {
    const rest = file.path.slice(prefix.length);
    const slash = rest.indexOf("/");
    if (slash < 0) entries.push({ file });
    else {
      const name = rest.slice(0, slash);
      if (!folders.has(name)) entries.push({ folder: name });
      folders.set(name, [...(folders.get(name) ?? []), file]);
    }
  }
  return <div className="dv-tree-level">
    {entries.map(entry => {
      if ("file" in entry) return <div key={entry.file.path}>{renderFile(entry.file, entry.file.path.slice(prefix.length))}</div>;
      const children = folders.get(entry.folder) ?? [];
      return <details open key={entry.folder}>
        <summary>{entry.folder}/ <small>{children.length}</small></summary>
        <ExplorerTree files={children} prefix={prefix + entry.folder + "/"} renderFile={renderFile} />
      </details>;
    })}
  </div>;
}

export function signature(text: string) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(36);
}

export function readSaved(key: string): Saved {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || "{}") as Partial<Saved>;
    return { comments: Array.isArray(saved.comments) ? saved.comments.filter(c => c && typeof c.path === "string" && typeof c.body === "string" && typeof c.line === "number" && (c.side === "old" || c.side === "new")) : [], viewed: saved.viewed && typeof saved.viewed === "object" ? saved.viewed : {}, reviewed: saved.reviewed, baseline: saved.baseline };
  } catch { return { comments: [], viewed: {} }; }
}

export function allAnchors(files: DiffFile[], changesOnly = false, hideWhitespace = false, contextOld = false): DiffAnchor[] {
  return files.flatMap(file => file.hunks.flatMap(h => {
    const visible = hideWhitespace ? new Set(pairLines(h.lines, true).flatMap(p => [p.left, p.right])) : null;
    return h.lines.flatMap<DiffAnchor>(l => {
    if (visible && !visible.has(l)) return [];
    if (changesOnly && l.kind === "context") return [];
    if (contextOld && l.kind === "context" && l.oldLine !== undefined && l.newLine !== undefined) return [
      { path: file.path, side: "old" as const, line: l.oldLine, text: l.text },
      { path: file.path, side: "new" as const, line: l.newLine, text: l.text },
    ];
    if (l.kind === "del" && l.oldLine !== undefined) return [{ path: file.path, side: "old" as const, line: l.oldLine, text: l.text }];
    if (l.newLine !== undefined) return [{ path: file.path, side: "new" as const, line: l.newLine, text: l.text }];
    return [];
    });
  }));
}
