import { api } from "../api";
import { vault } from "../crypto/client";

import { buildSharePayload } from "./share";
import { isShareConflictError, publishShareSnapshot } from "./share-snapshot";
import type { Item } from "./storage";
import { message, Mode, ActiveMode } from "./shareDialog-tools";

import type { useShareDialogState } from "./useShareDialogState";

export function shareDialogActions(state: ReturnType<typeof useShareDialogState>, { item, items = [] }: { item: Item; items?: Item[] }) {
  const {
    share,
    setShare,
    setKey,
    mode,
    setMode,
    modeBeforeOff,
    setModeBeforeOff,
    confirmOff,
    setConfirmOff,
    busy,
    setBusy,
    setError,
    setNotice,
    setStaleConflict,
    cancelExpiryEditor,
  } = state;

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

  return {
    create,
    rotateMode,
    chooseMode,
    cancelOff,
    stopSharing,
    refreshShareState,
    updateSnapshot,
  };
}
