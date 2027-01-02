import { useState, type FormEvent } from "react";
import { api, errorMessage, type Me } from "../api";
import { vault } from "../crypto/client";
import { Button, Card, Field, FormError } from "../ui";
import { Notice } from "./Security.common.tsx";

export function ChangeEmail({ me }: { me: Me }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setSent(null);
    try {
      const key = await vault.authKeyFor(password, me.kdf, me.keys.wrapped_account_key);
      if (!key) {
        setError("Your password is wrong.");
      } else {
        await api.changeEmail(key, email);
        setSent(email.trim());
        setEmail("");
        setPassword("");
      }
    } catch (err) {
      setError(errorMessage(err));
    }
    setBusy(false);
  }

  return (
    <Card>
      <form onSubmit={submit} className="flex flex-col gap-4 p-6">
        <h2 id="email" className="scroll-mt-6 text-[17px] font-semibold">Email address</h2>
        <p className="text-[13.5px] leading-[1.55] text-muted">
          Now <span className="text-ink">{me.user.email}</span>. We email a link to the new address, and nothing changes until you open it. Your files and password stay as they are.
        </p>
        <Field label="New email" type="email" name="new-email" autoComplete="off" inputMode="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <Field label="Your password" type="password" name="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        <div aria-live="polite">
          {error && <FormError>{error}</FormError>}
          {sent && <Notice>We sent a link to {sent}. Open it to finish. Your old address keeps working until then.</Notice>}
        </div>
        <Button type="submit" variant="plain" busy={busy}>{busy ? "Checking…" : "Send confirmation link"}</Button>
      </form>
    </Card>
  );
}
