import { BrowserIcon } from "./BrowserIcons";
import { ThemePicker, AccountMenu } from "./SuiteSettings";
import { SuiteWordmark } from "../../../../../prefill-web/src/SuiteWordmark";
import { AppMenuButton } from "../AppRail";
import { AppRail } from "../AppRail";
import { Icon } from "../icons";
import { documentAccept, spreadsheetAccept } from "./import-formats";

import type { SuiteModel } from "./useSuiteController";

export function SuiteHeader({ model }: { model: SuiteModel }) {
  const {
    me,
    onOpenSecurity,
    onLogout,
    app,
    labelFor,
    phone,
    view,
    status,
    say,
    setMoreMenu,
    open,
    choose,
    menu,
    toggle,
    newMenu,
    setNewMenu,
    setSettings,
    setSharing,
    setPalette,
    dragOverlay,
    folderInput,
    input,
    current,
    act,
    flush,
    transferring,
    receive,
    folderItem,
    account,
    primaryLabel,
    newMenuOptions,
    homeSearch,
    titleEl,
    folderInputAttrs,
  } = model;
  return (
<>
{dragOverlay && (
        <div className="drive-drop-overlay" aria-hidden="true">
          <div className="drive-drop-card">
            <span className="drive-drop-icon">
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 16V4M7 9l5-5 5 5" />
                <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
              </svg>
            </span>
            <strong>{current ? "Drop files to attach" : `Drop files or folders to upload to ${folderItem?.data.name ?? labelFor("My files")}`}</strong>
            <span>Encrypted in your browser before uploading</span>
          </div>
        </div>
      )}
      <AppRail
        current={view === "Home" && !current ? "home" : app}
        beforeSwitch={flush}
        onSearch={() => setPalette(true)}
        onSettings={() => account(() => setSettings(true))}
        onAccount={() => account(() => onOpenSecurity())}
        accountInitial={me.user.email[0]}
        accountLabel={me.user.email}
      />
      <input
        hidden
        type="file"
        ref={input}
        multiple={!current && app === "drive"}
        accept={current || app === "drive" ? undefined : app === "docs" ? documentAccept : spreadsheetAccept}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          act(() => receive(files));
        }}
      />
      <input
        hidden
        type="file"
        ref={folderInput}
        multiple
        {...folderInputAttrs}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          act(() => receive(files));
        }}
      />
      <header className="mast">
        <AppMenuButton />
        {!current && view !== "Home" && (
          <button type="button" className="mobile mast-menu-btn" aria-label={menu ? "Close menu" : "Open menu"} aria-expanded={menu} onClick={() => toggle(!menu)}>
            <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" stroke="currentColor" strokeWidth="1.8"><path d="M2 5h16M2 10h16M2 15h16" /></svg>
          </button>
        )}
        {current && (
          <button
            type="button"
            className="mast-back" aria-label="Back to library"
            disabled={transferring}
            onClick={() =>
              account(() => {
                open("");
                history.replaceState(null, "", location.pathname);
                say("");
              })
            }
          >
            ← <span className="max-sm:hidden">Back</span>
          </button>
        )}
        <SuiteWordmark product={view === "Home" && !current ? "Home" : app === "drive" ? "Drive" : app === "docs" ? "Docs" : "Sheets"} />
        {view === "Home" && !current ? homeSearch : titleEl}
        <span className="status" aria-live="polite" key={status}>
          {status.startsWith("Uploaded") && <svg aria-hidden="true" className="drive-upload-finished" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10" /><path d="M7 12l3 3 7-7" /></svg>}
          {status}
        </span>
        {current && (
          <button type="button" className="mast-action editor-share" onClick={() => setSharing(current.id)} title="Share a read-only link">
            Share
          </button>
        )}
        {current && (
          <button type="button" className="mast-action max-sm:hidden" onClick={() => choose(true)} title="Attach a file from Drive">
            ＋ <span>Attach</span>
          </button>
        )}
        {!phone && <ThemePicker />}
        {!phone && (
          <button type="button" className="settings-btn" aria-label="Settings" title="Settings" onClick={() => account(() => setSettings(true))}>
            <Icon name="settings" />
            <span className="max-lg:hidden">Settings</span>
          </button>
        )}
        {!current && view !== "Home" && (
          <div className="mobile-new-wrap" data-new-menu>
            <button type="button" className="mast-primary mobile" aria-label={primaryLabel} title={primaryLabel} aria-expanded={newMenu} onClick={() => setNewMenu((v) => !v)}>
              <BrowserIcon name="plus" /><span className="primary-label">New</span>
            </button>
            {phone && newMenu && newMenuOptions}
          </div>
        )}
        {current && phone ? (
          <button type="button" className="mast-more" aria-label="More actions" onClick={() => setMoreMenu(true)}>
            •••
          </button>
        ) : (
          <AccountMenu me={me} onAccount={() => account(() => onOpenSecurity())} onSettings={() => account(() => setSettings(true))} onLogout={() => account(onLogout)} />
        )}
      </header>
</>
  );
}
