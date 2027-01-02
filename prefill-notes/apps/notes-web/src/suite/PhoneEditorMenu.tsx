import { ThemePicker } from "./SuiteSettings";

import type { SuiteModel } from "./useSuiteController";
export function PhoneEditorMenu({ model }: { model: SuiteModel }) {
 const { onOpenSecurity, onLogout, phone, moreMenu, setMoreMenu, choose, setSettings, setSharing, sheetsApi, current, account, currentIsSheet, currentIsDoc } = model;
 return (
<>
{moreMenu && phone && current && (
        <div className="phone-more-sheet" role="dialog" aria-modal="true" aria-label="More actions" onClick={(e) => e.target === e.currentTarget && setMoreMenu(false)}>
          <div className="phone-sheet">
            <div className="phone-sheet-head">
              <strong className="truncate">{current.data.name}</strong>
              <button type="button" aria-label="Close" onClick={() => setMoreMenu(false)}>
                ×
              </button>
            </div>
            <button type="button" className="phone-row" onClick={() => (setMoreMenu(false), setSharing(current.id))}>
              Share view-only link
            </button>
            <button type="button" className="phone-row" onClick={() => (setMoreMenu(false), choose(true))}>
              Attach a file from Drive
            </button>
            {currentIsSheet && (
              <>
                <button type="button" className="phone-row" onClick={() => (setMoreMenu(false), sheetsApi.current?.exportFile("xlsx"))}>
                  Export XLSX
                </button>
                <button type="button" className="phone-row" onClick={() => (setMoreMenu(false), sheetsApi.current?.exportFile("csv"))}>
                  Export values · CSV
                </button>
                <button type="button" className="phone-row" onClick={() => (setMoreMenu(false), sheetsApi.current?.exportFile("selection-csv"))}>
                  Export selection · CSV
                </button>
                <button type="button" className="phone-row" onClick={() => (setMoreMenu(false), sheetsApi.current?.exportFile("png"))}>
                  Export selection · PNG
                </button>
              </>
            )}
            {currentIsDoc && (
              <button type="button" className="phone-row" onClick={() => (setMoreMenu(false), window.print())}>
                Print / PDF
              </button>
            )}
            <div className="phone-sheet-label">Theme</div>
            <div className="phone-theme-row">
              <ThemePicker />
            </div>
            <button type="button" className="phone-row" onClick={() => (setMoreMenu(false), setSettings(true))}>
              Settings
            </button>
            <button type="button" className="phone-row" onClick={() => (setMoreMenu(false), account(() => onOpenSecurity()))}>
              Account &amp; security
            </button>
            <button type="button" className="phone-row danger" onClick={() => (setMoreMenu(false), account(onLogout))}>
              Sign out
            </button>
          </div>
        </div>
      )}
</>
 );
}
