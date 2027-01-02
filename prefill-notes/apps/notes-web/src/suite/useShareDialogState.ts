import { useEffect, useState } from "react";
import { api, type Me, type OwnerShare } from "../api";
import { BASE } from "../base";
import { vault } from "../crypto/client";

import { shareUrl } from "./share";
import type { Item } from "./storage";
import { message, Mode, ActiveMode } from "./shareDialog-tools";

export type ShareDialogInput = { item: Item; me: Me; items?: Item[]; onClose: () => void };

export function useShareDialogState(item: Item) {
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

  function cancelExpiryEditor() {
    setShowExpiryPicker(false);
    setExpiryInput("");
    setError("");
    setNotice("");
  }

  return {
    loading,
    setLoading,
    share,
    setShare,
    key,
    setKey,
    mode,
    setMode,
    modeBeforeOff,
    setModeBeforeOff,
    confirmOff,
    setConfirmOff,
    busy,
    setBusy,
    error,
    setError,
    notice,
    setNotice,
    email,
    setEmail,
    showExpiryPicker,
    setShowExpiryPicker,
    expiryInput,
    setExpiryInput,
    staleConflict,
    setStaleConflict,
    link,
    cancelExpiryEditor,
  };
}
