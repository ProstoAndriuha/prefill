import { useState, type FormEvent } from "react";
import { appPath } from "../base";
import { api, errorMessage, type Me } from "../api";
import { vault } from "../crypto/client";
import { Button, Card, Field, FormError } from "../ui";

export function DeleteAccount({ me }: { me: Me }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || typed !== "delete") return;
    setBusy(true);
    setError(null);
    try {
      const key = await vault.authKeyFor(password, me.kdf, me.keys.wrapped_account_key);
      if (!key) {
        setError("Your password is wrong.");
      } else {
        await api.deleteAccount(key);
        await vault.lock();
        localStorage.clear();
        location.assign(appPath("/signup"));
        return;
      }
    } catch (err) {
      setError(errorMessage(err));
    }
    setBusy(false);
  }

  return (
    <Card>
      <form onSubmit={submit} className="flex flex-col gap-4 p-6">
        <h2 id="delete" className="scroll-mt-6 text-[17px] font-semibold">Delete account</h2>
        <p className="text-[13.5px] leading-[1.55] text-muted">
          This deletes your prefill account, which you use for Notes, Journal, Tasks, Drive, Docs, Sheets and Books. Everything you stored in every prefill app is removed from our server, and a paid plan ends. It can't be undone. Export from each app first if you want a copy.
        </p>
        {!open ? (
          <Button type="button" variant="plain" onClick={() => setOpen(true)}>Delete my account…</Button>
        ) : (
          <>
            <Field label="Your password" type="password" name="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
            <Field label="Type delete to confirm" name="confirm" autoComplete="off" required value={typed} onChange={(e) => setTyped(e.target.value)} />
            <div aria-live="polite">{error && <FormError>{error}</FormError>}</div>
            <Button type="submit" busy={busy} disabled={typed !== "delete" || !password}>{busy ? "Deleting…" : "Delete everything"}</Button>
          </>
        )}
      </form>
    </Card>
  );
}
