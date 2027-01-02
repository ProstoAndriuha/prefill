import { AppMenuButton } from "../../../../prefill-notes/apps/notes-web/src/AppRail";
import { SuiteWordmark } from "../../SuiteWordmark";
import { CodeIcon } from "./CodeIcon";
import "./code.css";
export function CodeThreadHeader({ c }: { c: ReturnType<typeof import("./useCodeController").useCodeController> }) {
 const {
    inspectorOpen,
    sidebarCollapsed,
    setSidebarCollapsed,
    wsState,
    activeThread,
    openInspector,
    closeInspector,
    archived,
  } = c;
 return (<header className="code-topbar">
                <div className="code-row" style={{ minWidth: 0 }}>
                  <span className={`code-mobile-brand${sidebarCollapsed ? " is-sidebar-collapsed" : ""}`}><AppMenuButton /><SuiteWordmark product="Code" /></span>
                  {sidebarCollapsed && (
                    <button
                      type="button"
                      className="code-mini-btn"
                      title="Expand sidebar (⌘B)"
                      aria-label="Expand sidebar"
                      onClick={() => setSidebarCollapsed(false)}
                    >
                      <CodeIcon name="sidebar" />
                    </button>
                  )}
                  <strong className="code-topbar-title">{activeThread?.title ?? "Workspace"}</strong>
                  {activeThread && !archived && (
                    <span className="code-topbar-meta" role="img" title={`Sandbox ${activeThread.sandbox_state}; connection ${wsState}`} aria-label={`Sandbox ${activeThread.sandbox_state}; connection ${wsState}`}>
                      <span className={`code-connection-dot ${wsState === "open" ? "is-connected" : ""}`} />
                      <span className="code-topbar-status-text">{wsState === "open" ? `Sandbox ${activeThread.sandbox_state}` : wsState}</span>
                    </span>
                  )}
                </div>
                {activeThread && !archived && (
                  <div className="code-row">
                    <button
                      type="button"
                      className="code-btn code-inspector-toggle"
                      aria-expanded={inspectorOpen}
                      title="Search workspace (⌘/Ctrl P) · Terminal (Ctrl `) · Review (⌘/Ctrl Shift E)"
                      onClick={() => {
                        if (inspectorOpen) closeInspector();
                        else openInspector();
                      }}
                    >
                      <CodeIcon name="panel" size={16} /> {inspectorOpen ? "Hide workspace" : "Workspace"}
                    </button>
                  </div>
                )}
              </header>);
}
