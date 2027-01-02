import { Suspense } from "react";
import { CodeIcon } from "./CodeIcon";
import { PortalPanel } from "./PortalPanel";
import { Glyph, WorkspaceLauncher, labels } from "./WorkspaceLauncher";
import "./workspace.css";
import { Files, Terminal } from "./workspace-tools";
import type { useWorkspaceController } from "./useWorkspaceController";
export function WorkspaceView({ c }: { c: ReturnType<typeof useWorkspaceController> }) {
 const {
    p,
    layout,
    set,
    tabs,
    active,
    dock,
    recent,
    section,
    sectionTo,
    height,
    resize,
    waking,
    wake,
    error,
    report,
    strip,
    update,
    open,
    select,
    close,
    file,
    title,
    current,
  } = c;
return (
    <div className="ws">
      <div className="ws-bar">
        <div className="ws-tabs" ref={strip} role="tablist" aria-label="Workspace tabs">
          {tabs.map((t) => (
            <div className="ws-tab" key={t.id} data-active={active === t.id}>
              <button
                role="tab"
                aria-selected={active === t.id}
                tabIndex={active === t.id ? 0 : -1}
                title={t.path || title(t)}
                onClick={() => select(t.id)}
                onKeyDown={(e) => {
                  if (e.key === "Delete") close(t);
                  if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)) return;
                  e.preventDefault();
                  const i =
                    e.key === "Home"
                      ? 0
                      : e.key === "End"
                        ? tabs.length - 1
                        : (tabs.indexOf(t) + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
                  select(tabs[i].id);
                  strip.current?.querySelectorAll<HTMLButtonElement>("[role=tab]")[i].focus();
                }}
              >
                <Glyph kind={t.kind} />
                <span>
                  {title(t)}
                  {t.dirty ? " •" : ""}
                </span>
              </button>
              <button aria-label={"Close " + title(t)} onClick={() => close(t)}>
                <CodeIcon name="close" size={14} />
              </button>
            </div>
          ))}
        </div>
        {current.kind !== "new" && (
          <button title="New tab" aria-label="New tab" onClick={() => open({ kind: "new" }, false, true)}>
            <CodeIcon name="plus" />
          </button>
        )}
        <div className="ws-space" />
        {current.kind === "terminal" && tabs.length > 1 && (
          <button
            title="Dock terminal"
            aria-label="Dock terminal"
            onClick={() => set({ ...layout, dock: active, active: tabs.find((t) => t.id !== active)!.id })}
          >
            <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor">
              <rect x="2" y="3" width="16" height="14" rx="3" />
              <path d="M2 12h16" />
            </svg>
          </button>
        )}
        <button
          className="code-expand"
          title={p.expanded ? "Restore workspace" : "Expand workspace"}
          aria-label={p.expanded ? "Restore workspace" : "Expand workspace"}
          onClick={p.onExpand}
        >
          <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6">
            <path d={p.expanded ? "M2 7h5V2m6 16v-5h5" : "M3 11v6h6M11 3h6v6"} />
          </svg>
        </button>
        <button
          className="code-inspector-close"
          aria-label="Hide workspace"
          title="Hide workspace"
          onClick={p.onClose}
        >
          <CodeIcon name="panel" size={17} />
        </button>
      </div>
      {error && (
        <button role="alert" className="ws-error" onClick={() => report("")}>
          {error} ×
        </button>
      )}
      {tabs.map((t) => {
        const shown = active === t.id || dock === t.id;
        const visible = p.visible && shown;
        return (
          <div
            className={"ws-body" + (dock === t.id ? " ws-dock" : "")}
            key={t.id}
            role="tabpanel"
            aria-label={title(t)}
            hidden={!shown}
            style={dock === t.id ? { height } : undefined}
          >
            {dock === t.id && (
              <div
                className="ws-grip"
                role="separator"
                aria-label="Resize terminal"
                tabIndex={0}
                aria-valuenow={height}
                aria-valuemin={120}
                aria-valuemax={640}
                onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
                onPointerMove={(e) => {
                  if (e.currentTarget.hasPointerCapture(e.pointerId))
                    resize(
                      Math.max(
                        120,
                        Math.min(
                          640,
                          e.currentTarget.parentElement!.getBoundingClientRect().bottom - e.clientY,
                        ),
                      ),
                    );
                }}
                onKeyDown={(e) => {
                  if (["ArrowUp", "ArrowDown"].includes(e.key)) {
                    e.preventDefault();
                    resize(Math.max(120, Math.min(640, height + (e.key === "ArrowUp" ? 20 : -20))));
                  }
                }}
              />
            )}
            <Suspense fallback={<p className="ws-message">Opening {title(t)}…</p>}>
              {t.kind === "new" ? (
                <WorkspaceLauncher
                  threadId={p.threadId}
                  visible={visible}
                  running={p.running}
                  portals={p.discovery.portals}
                  open={open}
                  recent={recent}
                />
              ) : t.kind === "review" ? (
                <>
                  <div className="ws-review">
                    {(["review", "findings", "checks"] as const).map((k) => (
                      <button key={k} aria-pressed={section === k} onClick={() => sectionTo(k)}>
                        {k === "review" ? "Changes" : labels[k]}
                        {k === "findings" && p.count ? " " + p.count : ""}
                      </button>
                    ))}
                    {p.pr}
                  </div>
                  {section === "review" ? p.review : section === "findings" ? p.findings : p.checks}
                </>
              ) : !p.running ? (
                <div className="ws-message">
                  <button
                    className="code-btn"
                    disabled={waking}
                    onClick={async () => {
                      wake(true);
                      try {
                        await p.onWake();
                      } catch (e) {
                        report(String(e));
                      } finally {
                        wake(false);
                      }
                    }}
                  >
                    {waking ? "Connecting…" : "Wake workspace"}
                  </button>
                </div>
              ) : t.kind === "browser" ? (
                <PortalPanel
                  threadId={p.threadId}
                  visible={visible}
                  discovery={p.discovery}
                  revision={p.revision}
                  startup={p.startup}
                  initialPort={t.port}
                  initialPath={t.path}
                  onTitle={(title) => update(t.id, { title })}
                  onStart={p.onSend}
                  onVisualComment={p.onSend}
                  onSource={file}
                  onTerminal={() => (dock ? select(dock) : open({ kind: "terminal" }, true, true))}
                />
              ) : t.kind === "terminal" ? (
                <Terminal
                  threadId={p.threadId}
                  sessionId={t.id}
                  visible={visible}
                  onAsk={p.onAsk}
                  onNew={() => open({ kind: "terminal" })}
                  onBrowser={(port, path) => open({ kind: "browser", port, path })}
                />
              ) : (
                <Files
                  threadId={p.threadId}
                  path={t.path}
                  line={t.line}
                  visible={visible}
                  onOpen={file}
                  onAsk={p.onAsk}
                  onSaved={p.onSaved}
                  onDirty={(dirty) => update(t.id, { dirty })}
                />
              )}
            </Suspense>
          </div>
        );
      })}
    </div>
  );
}
