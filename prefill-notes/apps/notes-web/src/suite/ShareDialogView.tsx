

import { Modal } from "./Modal";

import { formatExpiry, localMinute } from "./shareDialog-tools";
import type { useShareDialogController } from "./useShareDialogController";

export function ShareDialogView({ c }: { c: ReturnType<typeof useShareDialogController> }) {
  const {
    addPerson,
    busy,
    cancelExpiryEditor,
    cancelOff,
    chooseMode,
    confirmOff,
    copyLink,
    create,
    email,
    error,
    expiryInput,
    item,
    link,
    loading,
    mode,
    notice,
    onClose,
    openExpiryEditor,
    refreshShareState,
    removePerson,
    setEmail,
    setExpiryInput,
    share,
    showExpiryPicker,
    staleConflict,
    stopSharing,
    updateExpiry,
    updateSnapshot,
  } = c;
  return (
    <Modal close={onClose} label="Share view-only link">
      <div className="share-dialog">
        <h2>Share “{item.data.name || "Untitled"}”</h2>
        <p className="share-sub">View only. People you share with can read and download a copy, but can't edit it or see your other files.</p>
        {error && (
          <p className="share-error" role="alert">
            {error}
          </p>
        )}
        {loading ? (
          <p className="share-note">Checking sharing…</p>
        ) : (
          <>
            <div className="share-access" role="radiogroup" aria-label="Who can view">
              <button
                type="button"
                role="radio"
                aria-checked={mode === "onlyme"}
                data-on={mode === "onlyme"}
                disabled={!!busy}
                onClick={() => chooseMode("onlyme")}
              >
                <b>Only me</b>
                <span>Sharing off. Any existing link stops working.</span>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={mode === "public"}
                data-on={mode === "public"}
                disabled={!!busy}
                onClick={() => chooseMode("public")}
              >
                <b>Anyone with the link</b>
                <span>No account needed. The key stays in the link.</span>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={mode === "accounts"}
                data-on={mode === "accounts"}
                disabled={!!busy}
                onClick={() => chooseMode("accounts")}
              >
                <b>Only people I add</b>
                <span>They sign in with the email you add.</span>
              </button>
            </div>

            {share && confirmOff && mode === "onlyme" ? (
              <div className="share-confirm" role="alert">
                <p>
                  Turn off sharing? Anyone with the current link loses access. If you share this item again later, it
                  will create a new link.
                </p>
                <div className="share-row-actions">
                  <button
                    type="button"
                    className="danger solid"
                    disabled={busy === "stop"}
                    onClick={() => void stopSharing()}
                  >
                    {busy === "stop" ? "Turning off…" : "Turn off sharing"}
                  </button>
                  <button type="button" disabled={busy === "stop"} onClick={cancelOff}>
                    Cancel
                  </button>
                </div>
              </div>
            ) : !share ? (
              mode === "onlyme" ? (
                <p className="share-note share-onlyme">
                  Only you can open this item. Choose Anyone with the link or Only people I add to create a share link.
                </p>
              ) : (
                <div className="share-create">
                  <button type="button" className="solid" disabled={!!busy} onClick={() => void create()}>
                    {busy === "create" ? "Preparing link…" : "Create view-only link"}
                  </button>
                  <p className="share-note">
                    {mode === "public"
                      ? "Anyone who gets the full link can view this snapshot."
                      : "After creating the link, add the people who should be able to view it."}
                  </p>
                </div>
              )
            ) : (
              <>
                <div className="share-link-block">
                  <label htmlFor="share-link">Share link</label>
                  <div className="share-link-row">
                    <input
                      id="share-link"
                      aria-label="Share link"
                      readOnly
                      value={link}
                      onFocus={(e) => e.currentTarget.select()}
                    />
                    <button type="button" className="solid" onClick={(e) => void copyLink(e.currentTarget)}>
                      Copy link
                    </button>
                  </div>
                  <p className="share-note">
                    {mode === "public"
                      ? "Anyone with this link can view. The key after # is never sent to the server."
                      : share.grants.length
                        ? "Send this link to the people listed below. They'll sign in with the email you added."
                        : "Add at least one person below, or the link won't open for anyone."}
                  </p>
                </div>

                <p className="share-note">Shared view is a snapshot. Update it after you edit.</p>
                <div className="share-row-actions">
                  <button
                    type="button"
                    title="Refresh the shared view with your latest edits"
                    disabled={!!busy}
                    onClick={() => void updateSnapshot()}
                  >
                    {busy === "update" ? "Updating…" : "Update shared view"}
                  </button>
                  {staleConflict && (
                    <button
                      type="button"
                      disabled={!!busy}
                      onClick={() => void refreshShareState()}
                    >
                      {busy === "refresh" ? "Refreshing…" : "Refresh share"}
                    </button>
                  )}
                </div>

                {showExpiryPicker ? (
                  <form className="share-link-block" onSubmit={(event) => {
                    event.preventDefault();
                    void updateExpiry(new Date(expiryInput).getTime());
                  }}>
                    <label htmlFor="expiry-input">Set expiry date (local time)</label>
                    <div className="share-row-actions share-expiry">
                      <input
                        id="expiry-input"
                        type="datetime-local"
                        required
                        disabled={!!busy}
                        value={expiryInput}
                        onChange={(e) => setExpiryInput(e.target.value)}
                        min={localMinute(Date.now() + 60_000)}
                      />
                      <button type="submit" className="solid" disabled={!!busy || !expiryInput}>Set</button>
                      <button type="button" disabled={!!busy} onClick={cancelExpiryEditor}>Cancel</button>
                      {share.expires_at != null && (
                        <button type="button" disabled={!!busy} onClick={() => void updateExpiry(null)}>
                          Never expire
                        </button>
                      )}
                    </div>
                  </form>
                ) : (
                  <div className="share-row-actions share-expiry">
                    <span className="share-note">
                      {share.expires_at == null ? "Never expires" :
                        `${share.expires_at <= Date.now() ? "Expired" : "Expires"} ${formatExpiry(share.expires_at)}`}
                    </span>
                    <button type="button" disabled={!!busy} onClick={openExpiryEditor}>Edit expiry</button>
                  </div>
                )}

                <section className="share-people" aria-labelledby="share-people-h">
                  <h3 id="share-people-h">People with access</h3>
                  {share.grants.length === 0 ? (
                    <p className="share-note">No one added yet.</p>
                  ) : (
                    <ul>
                      {share.grants.map((g) => (
                        <li key={g.user_id}>
                          <span>{g.email}</span>
                          <button
                            type="button"
                            aria-label={`Remove ${g.email}`}
                            disabled={!!busy}
                            onClick={() => void removePerson(g.user_id)}
                          >
                            Remove
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <form className="share-add-form" onSubmit={addPerson}>
                    <input
                      type="email"
                      aria-label="Email address of person to add"
                      placeholder="name@example.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                    />
                    <button type="submit" disabled={!!busy || !email.trim()}>
                      {busy === "grant" ? "Adding…" : "Add person"}
                    </button>
                  </form>
                </section>
              </>
            )}
            <p className="share-notice" role="status" aria-live="polite" key={notice}>
              {notice}
            </p>
          </>
        )}
      </div>
    </Modal>
  );
}
