import { LockGlyph } from "./home-tools";

import { RailGlyph } from "../AppRail";
import { handOffTo } from "../cross";
import { modKey } from "../platform";

import { fmtWhen } from "./bits";

import { ACCENT } from "./home-tools";
import type { HomeProps } from "./useHomePreferences";
import type { useHomePreferences } from "./useHomePreferences";
import type { useHomeLibrary } from "./useHomeLibrary";
import type { useHomeActivity } from "./useHomeActivity";
import type { useHomeActions } from "./useHomeActions";

export function useHomePanels(previous: HomeProps & ReturnType<typeof useHomePreferences> & ReturnType<typeof useHomeLibrary> & ReturnType<typeof useHomeActivity> & ReturnType<typeof useHomeActions>) {
  const {
    widgets,
    capture,
    setCapture,
    captureKind,
    setCaptureKind,
    saved,
    setSaved,
    busy,
    privateMode,
    top,
    favorites,
    saveCapture,
  } = previous;
  const capturePanel = widgets.capture ? (
    <section key="capture" aria-labelledby="home-capture" className="home-panel home-panel--capture" data-widget="capture">
      <div className="home-panel-head">
        <h2 id="home-capture" className="home-panel-title">Quick capture</h2>
        <div className="home-capture-kind" role="group" aria-label="Save quick capture as">
          {(["note", "task"] as const).map((k) => (
            <button key={k} type="button" aria-pressed={captureKind === k} onClick={() => setCaptureKind(k)}>
              {k === "note" ? "Note" : "Task"}
            </button>
          ))}
        </div>
      </div>
      <textarea
        aria-label="Quick capture: what's on your mind?"
        value={capture}
        onChange={(e) => {
          setCapture(e.target.value);
          setSaved(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            void saveCapture();
          }
        }}
        rows={5}
        placeholder={captureKind === "task" ? "What needs doing? The first line becomes the task." : "What's on your mind? The first line becomes the note title."}
        className="home-capture"
      />
      <div className="home-capture-foot">
        <button type="button" className="home-capture-save" disabled={!capture.trim() || busy} onClick={() => void saveCapture()}>
          {busy ? "Saving…" : captureKind === "task" ? "Add task" : "Save note"}
        </button>
        <span className="home-capture-hint" aria-hidden="true">
          {modKey} Enter to save
        </span>
        {saved && (
          <span role="status" className="home-capture-saved">
            Saved to {saved.kind === "task" ? "Tasks" : "Notes"} ·{" "}
            <button type="button" onClick={() => void handOffTo(saved.kind === "task" ? "tasks" : "notes", `/${saved.kind === "task" ? "tasks" : "notes"}/#${saved.id}`)}>
              Open
            </button>
          </span>
        )}
      </div>
    </section>
  ) : null;

  const continueSection = (
    <section key="continue" aria-labelledby="home-continue" className="home-section">
      <div className="home-section-head">
        <h2 id="home-continue" className="home-section-title">
          Continue working
        </h2>
        {privateMode ? (
          <span className="home-private-tag">
            <LockGlyph /> Private mode on
          </span>
        ) : (
          <span className="home-section-note">Recent from your apps</span>
        )}
      </div>
      {top.length === 0 ? (
        <div className="home-empty-panel">
          <p className="home-empty-title">Nothing to pick up yet.</p>
          <p className="home-empty small">Start a note, task or document and it will wait for you here.</p>
        </div>
      ) : (
        <div className="home-cards">
          {top.map((c) => (
            <div key={c.key} className={`home-card${c.concealed ? " is-concealed" : ""}`} data-kind={c.kind} style={{ ["--app-accent" as string]: ACCENT[c.appId] }}>
              <button type="button" className="home-card-main" onClick={c.open}>
                <span className="home-card-top">
                  <span className="home-card-app">
                    <span className="home-card-glyph" aria-hidden="true">
                      <RailGlyph id={c.appId} size={15} />
                    </span>
                    {c.app}
                  </span>
                  <span className="home-card-when">{c.when ? fmtWhen(c.when) : ""}</span>
                </span>
                <span className="home-card-title">{c.title}</span>
                <span className="home-card-preview">{c.preview}</span>
              </button>
              {c.reveal && (
                <button type="button" className="home-card-reveal" onClick={c.reveal.action}>
                  {c.reveal.label}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );

  const favoritesSection = (
    <section key="favorites" aria-labelledby="home-favorites" className="home-section">
      <div className="home-section-head">
        <h2 id="home-favorites" className="home-section-title">
          Favorites
        </h2>
        <span className="home-section-note">{favorites.length ? `${favorites.length} starred` : "Starred across your apps"}</span>
      </div>
      {favorites.length === 0 ? (
        <div className="home-empty-panel">
          <p className="home-empty-title">No favorites yet.</p>
          <p className="home-empty small">Star a note, document, sheet, file or journal entry and it will show up here.</p>
        </div>
      ) : (
        <div className="home-favs">
          {favorites.map((f) => (
            <button key={f.key} type="button" className="home-fav" onClick={f.open} style={{ ["--fav" as string]: ACCENT[f.appId] }}>
              <span className="home-fav-glyph" aria-hidden="true">
                <RailGlyph id={f.appId} size={16} />
              </span>
              <span className="home-fav-copy">
                <span className="home-fav-app">{f.app}</span>
                <span className="home-fav-title">{f.title}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  );

  return {
    capturePanel,
    continueSection,
    favoritesSection,
  };
}
