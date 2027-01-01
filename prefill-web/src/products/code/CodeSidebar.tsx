import { AppMenuButton } from "../../../../prefill-notes/apps/notes-web/src/AppRail";
import { SuiteWordmark } from "../../SuiteWordmark";
import { codeApi, type ThreadRow } from "./api";
import { CodeIcon } from "./CodeIcon";
import { ThreadHistory } from "./ThreadHistory";
import "./code.css";
export function CodeSidebar({ c }: { c: ReturnType<typeof import("./useCodeController").useCodeController> }) {
 const {
    loaded,
    view,
    setView,
    setMobilePane,
    setSidebarCollapsed,
    threads,
    setThreads,
    setRecoveryThreads,
    hasMoreThreads,
    historyLoading,
    historyError,
    repos,
    activeId,
    setActiveId,
    events,
    sentPrompts,
    setShowNewModal,
    creating,
    timing,
    startHistory,
    activeIdRef,
    loadMoreThreads,
    requestDeleteThread,
    requestDeleteProject,
    handleCreateThread,
  } = c;
 return (<aside className="code-sidebar">
          <div className="code-sidebar-head">
            <div className="code-brand-group"><AppMenuButton /><SuiteWordmark product="Code" /></div>
            <div className="code-row" style={{ gap: 4 }}>
              <button
                type="button"
                className="code-mini-btn"
                title="Collapse sidebar (⌘B)"
                aria-label="Collapse sidebar"
                onClick={() => setSidebarCollapsed(true)}
              >
                <CodeIcon name="sidebar" size={17} />
              </button>
            </div>
          </div>
          <div className="code-sidebar-actions">
            <button
              type="button"
              className="code-btn primary"
              onClick={() => setShowNewModal(true)}
            >
              <CodeIcon name="plus" size={16} /> New thread
            </button>
            <button
              type="button"
              className="code-btn"
              onClick={() => setView("onboarding")}
              title="Setup guide"
            >
              <CodeIcon name="book" size={16} /> Guide
            </button>
          </div>
          <ThreadHistory
            threads={threads}
            repos={repos}
            activeId={activeId}
            activePromptText={[...events.filter((event) => event.kind === "user_prompt").map((event) => String(event.payload.text ?? "")), ...sentPrompts.map((prompt) => prompt.text)].join("\n")}
            selected={view === "threads"}
            loaded={loaded}
            hasMore={hasMoreThreads}
            loadingMore={historyLoading}
            error={historyError}
            onLoadMore={() => void loadMoreThreads()}
            creating={creating}
            onNewThread={(repo) => void handleCreateThread(repo)}
            onRenameThread={async (id, title) => {
              await codeApi.renameThread(id, title);
              const rename = (rows: ThreadRow[]) => rows.map(row => row.id === id ? { ...row, title } : row);
              setThreads(rename);
              setRecoveryThreads(rename);
            }}
            onDeleteThread={requestDeleteThread}
            onDeleteProject={(name) => void requestDeleteProject(name)}
            onSelect={(id) => {
              if (id !== activeIdRef.current) {
                timing.select(id);
                startHistory(id);
              }
              setActiveId(id);
              setView("threads");
              setMobilePane("chat");
            }}
          />
          <button
            type="button"
            className="suite-settings-entry"
            aria-current={view === "settings" ? "page" : undefined}
            onClick={() => setView("settings")}
          >
            <CodeIcon name="settings" size={17} /> Settings &amp; keys
          </button>
        </aside>);
}
