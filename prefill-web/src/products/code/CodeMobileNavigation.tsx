
import "./code.css";
export function CodeMobileNavigation({ c }: { c: ReturnType<typeof import("./useCodeController").useCodeController> }) {
 const {
    view,
    setView,
    mobilePane,
    setMobilePane,
    setInspectorOpen,
    threads,
    openInspector,
    archived,
  } = c;
 return (<nav className="code-mobile-bar" aria-label="Code navigation">
          <button
            type="button"
            className={`code-mobile-tab${view === "threads" && mobilePane === "threads" ? " is-active" : ""}`}
            onClick={() => {
              setInspectorOpen(false);
              setView("threads");
              setMobilePane("threads");
            }}
          >
            Threads
          </button>
          <button
            type="button"
            className={`code-mobile-tab${(view === "threads" && mobilePane === "chat") || view === "onboarding" ? " is-active" : ""}`}
            onClick={() => {
              setInspectorOpen(false);
              setView(threads.length ? "threads" : "onboarding");
              setMobilePane("chat");
            }}
          >
            {threads.length ? "Chat" : "Guide"}
          </button>
          <button
            type="button"
            disabled={archived}
            className={`code-mobile-tab${view === "threads" && mobilePane === "inspector" ? " is-active" : ""}`}
            onClick={() => {
              setView("threads");
              openInspector();
            }}
          >
            Workspace
          </button>
          <button
            type="button"
            className={`code-mobile-tab${view === "settings" ? " is-active" : ""}`}
            onClick={() => { setInspectorOpen(false); setMobilePane("chat"); setView("settings"); }}
          >
            Settings
          </button>
        </nav>);
}
