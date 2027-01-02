import { type FormEvent } from "react";
import { api, ApiError } from "../api";
import { vault } from "../crypto/client";
import { burstOn } from "../celebrate";

import { isShareConflictError } from "./share-snapshot";
import type { Item } from "./storage";
import { message, localMinute } from "./shareDialog-tools";

import type { useShareDialogState } from "./useShareDialogState";

export function shareDialogPeopleActions(state: ReturnType<typeof useShareDialogState>, { item, me }: { item: Item; me: import("../api").Me }) {
  const {
    share,
    setShare,
    busy,
    setBusy,
    setError,
    setNotice,
    email,
    setEmail,
    setShowExpiryPicker,
    setExpiryInput,
    setStaleConflict,
    link,
  } = state;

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

  return {
    copyLink,
    addPerson,
    removePerson,
    updateExpiry,
    openExpiryEditor,
  };
}
