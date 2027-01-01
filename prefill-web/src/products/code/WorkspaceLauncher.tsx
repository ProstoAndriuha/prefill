import { useEffect, useRef, useState } from "react";
import { CodeIcon } from "./CodeIcon";
import { isRunningPortal, safePortalPath } from "./portalDiscovery";
import type { PortalInfo } from "./api";

export const labels = {
  new: "New tab",
  terminal: "Terminal",
  browser: "Browser",
  files: "Files",
  review: "Review",
  findings: "Findings",
  checks: "Checks",
  file: "File",
};
export type Tool = keyof typeof labels;
export type Destination = { kind: Tool; port?: number; path?: string; line?: number };
const actions = ["terminal", "browser", "files", "review"] as const;

export function Glyph({ kind }: { kind: Tool }) {
  if (kind === "new") return <CodeIcon name="plus" size={16} />;
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      fill="none"
      aria-hidden="true"
    >
      {kind === "terminal" ? (
        <>
          <rect x="3" y="3" width="18" height="18" rx="4" />
          <path d="m7 8 3 3-3 3m5 1h5" />
        </>
      ) : kind === "browser" ? (
        <>
          <circle cx="12" cy="12" r="9" />
          <ellipse cx="12" cy="12" rx="4" ry="9" />
          <path d="M3 12h18" />
        </>
      ) : kind === "files" ? (
        <path d="M3 7V6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM3 10h18" />
      ) : kind === "file" ? (
        <path d="M5 3h9l5 5v13H5zM14 3v6h5" />
      ) : (
        <>
          <rect x="4" y="3" width="16" height="18" rx="3" />
          <path d="M8 8h8m-8 4h4m0 4 2 2 3-4" />
        </>
      )}
    </svg>
  );
}

export function WorkspaceLauncher({
  threadId,
  visible,
  portals,
  open,
  running,
  recent,
}: {
  threadId: string;
  visible: boolean;
  portals: PortalInfo[];
  open: (to: Destination) => void;
  running: boolean;
  recent: string[];
}) {
  const [query, setQuery] = useState("");
  const [index, select] = useState(0);
  const [result, setResult] = useState<{ term: string; paths: string[]; error?: boolean }>();
  const input = useRef<HTMLInputElement>(null);
  const term = query.trim();
  const local = term.match(/^(?:https?:\/\/)?(?:localhost|127\.0\.0\.1)?:(\d{2,5})(\/.*)?$/i);
  const external = /^https?:\/\//i.test(term) && URL.canParse(term) && !local;
  const search = running && visible && term && !local && !external && !term.startsWith(">");
  useEffect(() => {
    if (!search) return;
    let current = true;
    const timer = setTimeout(async () => {
      try {
        const paths = await (await import("./workspaceFilesApi")).searchFiles(threadId, term);
        if (current) setResult({ term, paths });
      } catch {
        if (current) setResult({ term, paths: [], error: true });
      }
    }, 180);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [threadId, term, search]);
  useEffect(() => {
    if (visible) input.current?.focus();
  }, [visible]);
  const rows: { label: string; hint?: string; kind: Tool; run: () => void }[] = [];
  if (local && +local[1] <= 65535 && +local[1] >= 1024 && safePortalPath(local[2] || "/")) {
    rows.push({
      label: term,
      kind: "browser",
      run: () => open({ kind: "browser", port: +local[1], path: local[2] || "/" }),
    });
  } else if (external)
    rows.push({
      label: term,
      hint: "Open externally ↗",
      kind: "browser",
      run: () => window.open(term, "_blank", "noopener,noreferrer"),
    });
  else if (term) {
    for (const kind of [...actions, "findings", "checks"] as const)
      if (labels[kind].toLowerCase().includes(term.replace(/^>\s*/, "").toLowerCase()))
        rows.push({ label: labels[kind], kind, run: () => open({ kind }) });
  } else {
    for (const { port, service_type } of portals.filter(isRunningPortal))
      rows.push({
        label: service_type || "localhost",
        hint: ":" + port,
        kind: "browser",
        run: () => open({ kind: "browser", port }),
      });
  }
  for (const path of term
    ? search && result?.term === term
      ? result.paths.slice(0, 8)
      : []
    : recent.slice(0, 3))
    rows.push({ label: path, kind: "file", run: () => open({ kind: "file", path }) });
  const active = Math.min(index, rows.length - 1);
  useEffect(() => {
    if (term && visible)
      input.current
        ?.closest(".ws-launch")
        ?.querySelector('[data-selected="true"]')
        ?.scrollIntoView({ block: "nearest" });
  }, [term, active, visible]);
  return (
    <div className="ws-home">
      <div className="ws-launch">
        <label className="ws-search">
          <CodeIcon name="search" size={17} />
          <input
            ref={input}
            placeholder="Search files or enter a URL"
            aria-label="Search files, tools or URLs"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              select(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape" && query) {
                e.preventDefault();
                setQuery("");
                select(0);
              }
              if (e.key === "Enter" && term && !e.nativeEvent.isComposing) rows[active]?.run();
              if (term && rows.length && ["ArrowDown", "ArrowUp"].includes(e.key)) {
                e.preventDefault();
                select((active + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length);
              }
            }}
          />
        </label>
        {!term && (
          <>
            <div className="ws-label">
              Open
              <button
                title="Browse commands"
                aria-label="Browse commands"
                onClick={() => {
                  setQuery(">");
                  input.current?.focus();
                }}
              >
                <CodeIcon name="more" />
              </button>
            </div>
            <div className="ws-tiles">
              {actions.map((kind) => (
                <button key={kind} onClick={() => open({ kind })}>
                  <Glyph kind={kind} />
                  {labels[kind]}
                </button>
              ))}
            </div>
          </>
        )}
        {!term && rows.length > 0 && (
          <div className="ws-label">
            {rows.some((r) => r.kind === "browser") ? "Running services" : "Recent files"}
          </div>
        )}
        {rows.map((r, i) => (
          <div key={i}>
            {!term && r.kind === "file" && rows[i - 1]?.kind === "browser" && (
              <div className="ws-label">Recent files</div>
            )}
            <button className="ws-result" data-selected={!!term && active === i} onClick={r.run}>
              {r.hint?.startsWith(":") ? <i className="code-preview-dot" /> : <Glyph kind={r.kind} />}
              <span>{r.label}</span>
              <small>{r.hint}</small>
            </button>
          </div>
        ))}
        {term && !rows.length && (
          <p role="status">
            {search && result?.term !== term
              ? "Searching…"
              : search && result?.error
                ? "File search unavailable"
                : !running
                  ? "Wake the workspace to search files"
                  : "No matches"}
          </p>
        )}
      </div>
    </div>
  );
}
