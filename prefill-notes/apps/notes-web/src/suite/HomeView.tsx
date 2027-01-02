import { LockGlyph } from "./home-tools";

import { RailGlyph } from "../AppRail";

import { WIDGET_META, ACCENT } from "./home-tools";
import type { useHomeController } from "./useHomeController";

export function HomeView({ c }: { c: ReturnType<typeof useHomeController> }) {
  const {
    search,
    widgets,
    privacy,
    error,
    saveWidgets,
    updatePrivacy,
    moveWidget,
    greeting,
    name,
    dateLine,
    privateMode,
    query,
    hits,
    bodyNodes,
    meta,
  } = c;
  return (
    <div className="home-dash" data-private={privateMode ? "true" : undefined} data-user={meta.user}>
      <div className="home-head">
        <div className="home-greeting-wrap">
          <h1 className="home-greeting">
            {greeting}, {name}.
          </h1>
          <p className="home-dateline">
            <span>{dateLine}</span>
            <span className="home-dateline-sep" aria-hidden="true">
              /
            </span>
            <span className="home-dateline-lock">
              <LockGlyph /> Decrypted in this browser
            </span>
          </p>
        </div>
        <details className="home-customize">
          <summary className="home-customize-btn">
            <svg width="14" height="14" viewBox="0 0 14 14" shapeRendering="crispEdges" aria-hidden="true">
              <path fill="currentColor" d="M1 3h4v1H1zM7 3h6v1H7zM5 1h2v5H5zM1 9h7v1H1zM10 9h3v1h-3zM8 7h2v5H8z" />
            </svg>
            Customize
          </summary>
          <div className="home-customize-panel">
            <p className="home-customize-label">Privacy</p>
            <label>
              <input type="checkbox" checked={privacy.journalPreviews} disabled={privateMode} onChange={(e) => updatePrivacy({ ...privacy, journalPreviews: e.target.checked })} /> Show journal previews
            </label>
            <label>
              <input type="checkbox" checked={privacy.privateMode} onChange={(e) => updatePrivacy({ ...privacy, privateMode: e.target.checked })} /> Private mode
            </label>
            <p className="home-customize-hint">{privateMode ? "Previews are concealed across the suite while Private mode is on." : "Journal excerpts stay hidden on Home until you reveal them or turn previews on."}</p>
            <p className="home-customize-label">Widgets</p>
            {widgets.layout.map((id, i) => {
              const m = WIDGET_META[id];
              const checked = id === "today" ? widgets.tasks : id === "capture" ? widgets.capture : true;
              return (
                <div key={id} className="home-customize-row">
                  <label>
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={!!m.fixed}
                      onChange={(e) => {
                        if (id === "today") saveWidgets({ ...widgets, tasks: e.target.checked });
                        if (id === "capture") saveWidgets({ ...widgets, capture: e.target.checked });
                      }}
                    />
                    <span title={m.hint}>{m.name}</span>
                  </label>
                  <span className="home-customize-move">
                    <button type="button" aria-label={`Move ${m.name} up`} disabled={i === 0} onClick={() => moveWidget(id, -1)}>
                      ↑
                    </button>
                    <button type="button" aria-label={`Move ${m.name} down`} disabled={i === widgets.layout.length - 1} onClick={() => moveWidget(id, 1)}>
                      ↓
                    </button>
                  </span>
                </div>
              );
            })}
            <div className="home-customize-row">
              <label>
                <input type="checkbox" checked={widgets.journal} onChange={(e) => saveWidgets({ ...widgets, journal: e.target.checked })} />
                <span>Journal card</span>
              </label>
            </div>
          </div>
        </details>
      </div>

      {query ? (
        <section aria-labelledby="home-results" className="home-section">
          <div className="home-section-head">
            <h2 id="home-results" className="home-section-title">
              Search
            </h2>
            <span className="home-section-note">
              {hits.length === 0 ? `No matches for “${search.trim()}”` : `${hits.length} ${hits.length === 1 ? "match" : "matches"} for “${search.trim()}”`}
            </span>
          </div>
          {hits.length === 0 ? (
            <div className="home-empty-panel">
              <p className="home-empty-title">Nothing matched “{search.trim()}”.</p>
              <p className="home-empty small">Search looks through page titles and text, tasks, documents, spreadsheets, files and visible journal entries.</p>
            </div>
          ) : (
            <ul className="home-results">
              {hits.map((h) => (
                <li key={h.key}>
                  <button type="button" className="home-result" onClick={h.open} style={{ ["--app-accent" as string]: ACCENT[h.appId] }}>
                    <span className="home-result-app">
                      <span className="home-result-glyph" aria-hidden="true">
                        <RailGlyph id={h.appId} size={15} />
                      </span>
                      <span>{h.app}</span>
                    </span>
                    <span className="home-result-copy">
                      <b>{h.title}</b>
                      <small>{h.sub}</small>
                    </span>
                    <span className="home-result-go" aria-hidden="true">
                      →
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : (
        bodyNodes
      )}

      {error && (
        <p role="alert" className="home-error">
          {error}
        </p>
      )}

      <p className="home-lock">
        <LockGlyph />
        End-to-end encrypted. Everything above was decrypted in this browser.
      </p>
    </div>
  );
}
