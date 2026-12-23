import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError, errorMessage, type Me, type OwnerShare } from "../api";
import { BASE } from "../base";
import { vault } from "../crypto/client";
import { burstOn } from "../celebrate";
import { Modal } from "./Modal";
import { buildSharePayload, shareUrl } from "./share";
import { isShareConflictError, publishShareSnapshot } from "./share-snapshot";
import type { Item } from "./storage";

function message(e: unknown): string {
  if (e instanceof ApiError) return errorMessage(e);
  if (e instanceof Error && e.message === "share_key") return "Couldn't unlock this share link. Reload and try again.";
  if (e instanceof Error && e.message) return e.message;
  return "Something went wrong. Try again.";
}

/** Format expiry timestamp as readable date/time string */
function formatExpiry(ms: number | null): string {
  if (!ms) return "Never expires";
  const date = new Date(ms);
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function localMinute(ms: number | null): string {
  if (ms == null) return "";
  const offset = new Date(ms).getTimezoneOffset();
  return new Date(ms - offset * 60_000).toISOString().slice(0, 16);
}

type Mode = "onlyme" | "public" | "accounts";
type ActiveMode = "public" | "accounts";

export function ShareDialog({ item, me, items = [], onClose }: { item: Item; me: Me; items?: Item[]; onClose: () => void }) {
  const [loading, setLoading] = useState(true);
  const [share, setShare] = useState<OwnerShare | null>(null);
  const [key, setKey] = useState("");
  const [mode, setMode] = useState<Mode>("onlyme");
  const [modeBeforeOff, setModeBeforeOff] = useState<ActiveMode>("public");
  const [confirmOff, setConfirmOff] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [email, setEmail] = useState("");
  const [showExpiryPicker, setShowExpiryPicker] = useState(false);
  const [expiryInput, setExpiryInput] = useState("");
  const [staleConflict, setStaleConflict] = useState(false);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const existing = await api.ownerShare(item.id);
        if (!alive) return;
        if (existing) {
          const rawKey = await vault.ownerShareKey(item.id, existing.owner_key).catch(() => "");
          if (!alive) return;
          setShare(existing);
          setKey(rawKey);
          setMode(existing.public ? "public" : "accounts");
        } else {
          setMode("onlyme");
        }
      } catch (e) {
        if (alive) setError(message(e));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [item.id]);

  const link = share && mode !== "onlyme" ? shareUrl(BASE, share.token, mode === "public", key) : "";

  async function create() {
    if (busy || mode === "onlyme") return;
    setBusy("create");
    setError("");
    setNotice("");
    try {
      const payload = await buildSharePayload(item, items);
      const made = await vault.createShare(item.id, payload);
      const created = await api.createShare({
        token: made.token,
        item_id: item.id,
        public: mode === "public",
        owner_key: made.ownerKey,
        ciphertext: made.ciphertext,
        expires_at: null,
      });
      setShare(created);
      setKey(made.key);
      setNotice("View-only link created.");
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy("");
    }
  }

  async function rotateMode(next: ActiveMode) {
    if (!share) {
      setMode(next);
      setConfirmOff(false);
      return;
    }
    setBusy("mode");
    setError("");
    setNotice("");
    try {
      // Rotate the token whenever access changes, so links handed out under the old
      // access mode stop working and cannot come back to life if sharing is reopened.
      const token = await vault.newShareToken();
      const payload = await buildSharePayload(item, items);
      const ciphertext = await vault.updateShare(item.id, share.owner_key, token, payload);
      const updated = await api.updateShare(share.id, {
        public: next === "public",
        token,
        ciphertext,
        expected_revision: share.revision,
      });
      setShare(updated);
      setStaleConflict(false);
      setMode(next);
      setConfirmOff(false);
      setNotice(
        next === "public"
          ? "Anyone with the new link can view. Old links no longer work."
          : "Only people you add can view the new link. Old links no longer work.",
      );
    } catch (e) {
      if (isShareConflictError(e)) setStaleConflict(true);
      setError(message(e));
      if (mode === "onlyme") {
        setMode(modeBeforeOff);
        setConfirmOff(false);
      }
    } finally {
      setBusy("");
    }
  }

  function chooseMode(next: Mode) {
    if (busy || next === mode) return;
    setError("");
    setNotice("");
    if (next === "onlyme") {
      if (!share) {
        setMode("onlyme");
        setConfirmOff(false);
        return;
      }
      if (mode === "public" || mode === "accounts") setModeBeforeOff(mode);
      setMode("onlyme");
      setConfirmOff(true);
      return;
    }
    if (!share) {
      setMode(next);
      setConfirmOff(false);
      return;
    }
    if (confirmOff) {
      setConfirmOff(false);
      if (modeBeforeOff === next) {
        setMode(next);
        return;
      }
      void rotateMode(next);
      return;
    }
    if ((mode === "public" && next === "public") || (mode === "accounts" && next === "accounts")) return;
    if (share.public === (next === "public")) {
      setMode(next);
      return;
    }
    void rotateMode(next);
  }

  function cancelOff() {
    setMode(modeBeforeOff);
    setConfirmOff(false);
    setError("");
    setNotice("");
  }

  async function stopSharing() {
    if (!share || busy) return;
    setBusy("stop");
    setError("");
    setNotice("");
    try {
      await api.deleteShare(share.id);
      setShare(null);
      setStaleConflict(false);
      cancelExpiryEditor();
      setKey("");
      setMode("onlyme");
      setConfirmOff(false);
      setNotice("Sharing turned off. Old links no longer work.");
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy("");
    }
  }

  async function refreshShareState() {
    if (busy) return;
    setBusy("refresh");
    setError("");
    setNotice("");
    try {
      const latest = await api.ownerShare(item.id);
      cancelExpiryEditor();
      if (latest) {
        const rawKey = await vault.ownerShareKey(item.id, latest.owner_key).catch(() => "");
        setShare(latest);
        setKey(rawKey);
        setMode(latest.public ? "public" : "accounts");
        setStaleConflict(false);
        setNotice("Sharing settings refreshed. Review them before trying again.");
      } else {
        setShare(null);
        setKey("");
        setMode("onlyme");
        setStaleConflict(false);
        setNotice("Sharing was turned off elsewhere.");
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy("");
    }
  }

  async function updateSnapshot() {
    if (!share || busy) return;
    setBusy("update");
    setError("");
    setNotice("");
    try {
      const res = await publishShareSnapshot({
        share,
        encryptSnapshot: async (s) => {
          const payload = await buildSharePayload(item, items);
          return vault.updateShare(item.id, s.owner_key, s.token, payload);
        },
        updateShare: (id, body) => api.updateShare(id, body),
      });
      if (res.ok) {
        setShare(res.share);
        setStaleConflict(false);
        setNotice("Shared view updated to the latest version.");
      } else {
        if (res.conflict) setStaleConflict(true);
        setError(message(res.error));
      }
    } finally {
      setBusy("");
    }
  }

  async function copyLink(target?: HTMLElement) {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setNotice("Link copied.");
      burstOn(target, { count: 18, distance: 42, size: 4 });
    } catch {
      setNotice("Select the link and copy it.");
    }
  }

  async function addPerson(e: FormEvent) {
    e.preventDefault();
    if (!share || busy) return;
    const target = email.trim().toLowerCase();
    if (!target) return;
    setBusy("grant");
    setError("");
    setNotice("");
    try {
      const person = await api.lookupAccount(target);
      if (person.id === me.user.id) throw new Error("That's you — you already own this item.");
      const wrapped = await vault.wrapShareKey(item.id, share.owner_key, person.public_key);
      const grant = await api.addShareGrant(share.id, person.id, target, wrapped);
      setShare({ ...share, grants: [...share.grants.filter((g) => g.user_id !== grant.user_id), grant] });
      setEmail("");
      setNotice(`Added ${target}. Send them the link above; they'll sign in with that email.`);
    } catch (e) {
      if (e instanceof ApiError && e.code === "account_not_found")
        setError("No prefill account uses that email yet. They need to create an account first.");
      else setError(message(e));
    } finally {
      setBusy("");
    }
  }

  async function removePerson(userId: string) {
    if (!share || busy) return;
    setBusy("grant:" + userId);
    setError("");
    setNotice("");
    try {
      await api.removeShareGrant(share.id, userId);
      setShare({ ...share, grants: share.grants.filter((g) => g.user_id !== userId) });
      setNotice("Access removed for that account.");
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy("");
    }
  }

  async function updateExpiry(expiryMs: number | null) {
    if (!share || busy) return;
    setBusy("expiry");
    setError("");
    setNotice("");
    try {
      const updated = await api.updateShare(share.id, { expires_at: expiryMs, expected_revision: share.revision });
      setShare(updated);
      setStaleConflict(false);
      setShowExpiryPicker(false);
      setExpiryInput("");
      setNotice(expiryMs === null ? "Expiry removed." : "Expiry saved.");
    } catch (e) {
      if (isShareConflictError(e)) setStaleConflict(true);
      setError(message(e));
    } finally {
      setBusy("");
    }
  }

  function openExpiryEditor() {
    setShowExpiryPicker(true);
    setExpiryInput(localMinute(share?.expires_at ?? null));
    setError("");
    setNotice("");
  }

  function cancelExpiryEditor() {
    setShowExpiryPicker(false);
    setExpiryInput("");
    setError("");
    setNotice("");
  }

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
