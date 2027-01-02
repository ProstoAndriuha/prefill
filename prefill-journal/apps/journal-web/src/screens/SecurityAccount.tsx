import { useState, type FormEvent } from "react";
import { appPath } from "../base";
import { useEffect } from "react";
import { api, errorMessage, type DeviceSession, type Me } from "../api";
import { vault } from "../crypto/client";
import { Button, Card, Field, FormError } from "../ui";
import { Notice } from "./SecurityCredentials";

export /** The price shown for a paid plan; a price of zero means it hasn't been set yet, not that the plan is free. */
/** Deleting the account removes everything it stored in every prefill app, and ends any paid plan. */
function DeleteAccount({ me }: { me: Me }) {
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

export /** Changing the address needs the password and a link opened from the NEW address. */
function ChangeEmail({ me }: { me: Me }) {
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
          Now <span className="text-ink">{me.user.email}</span>. We email a link to the new address, and nothing changes until you open it. Your journals and password stay as they are.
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

export const ago = (iso: string) => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 90) return "just now";
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 129600) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
};

export /** Every browser signed in to this account, with a way to sign each one out. */
function Devices({ onSignedOut }: { onSignedOut: () => void }) {
  const [list, setList] = useState<DeviceSession[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => api.sessions().then(setList, (e) => setError(errorMessage(e)));
  useEffect(() => void load(), []);

  async function run(key: string, fn: () => Promise<unknown>, own = false) {
    if (busy) return;
    setBusy(key);
    setError(null);
    try {
      await fn();
      if (own) return onSignedOut();
      await load();
    } catch (e) {
      setError(errorMessage(e));
    }
    setBusy(null);
  }

  const [showAll, setShowAll] = useState(false);
  const others = list?.filter((s) => !s.current).length ?? 0;
  const sorted = list ? [...list].sort((a, b) => Number(b.current) - Number(a.current) || new Date(b.last_seen_at).getTime() - new Date(a.last_seen_at).getTime()) : [];
  const visible = showAll ? sorted : sorted.slice(0, 3);
  const hidden = sorted.length - visible.length;
  return (
    <Card>
      <div className="flex flex-col gap-4 p-6">
        <h2 id="devices" className="scroll-mt-6 text-[17px] font-semibold">Signed-in devices</h2>
        <p className="text-[13.5px] leading-[1.55] text-muted">Where you are logged in. Signing a device out ends its session; it needs your password to get back in.</p>
        {others > 0 && (
          <Button type="button" variant="plain" busy={busy === "others"} onClick={() => run("others", api.revokeOtherSessions)}>
            Sign out all other devices
          </Button>
        )}
        {list === null && !error && <p className="text-[13.5px] text-muted">Loading…</p>}
        <ul className="flex flex-col gap-2">
          {visible.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-4 border border-hair p-3">
              <span>
                <span className="block text-[14px] font-medium">
                  {s.device}
                  {s.current && <span className="ml-2 font-mono text-[11px] text-muted">this device</span>}
                </span>
                <span className="block font-mono text-[12px] text-muted">Active {ago(s.last_seen_at)} · signed in {new Date(s.created_at).toLocaleDateString()}</span>
              </span>
              <Button type="button" variant="plain" busy={busy === s.id} onClick={() => run(s.id, () => api.revokeSession(s.id), s.current)}>
                {s.current ? "Log out" : "Sign out"}
              </Button>
            </li>
          ))}
        </ul>
        {hidden > 0 && (
          <button type="button" onClick={() => setShowAll(true)} className="self-start font-mono text-[12px] text-muted underline underline-offset-4 hover:text-ink">
            Show {hidden} more {hidden === 1 ? "session" : "sessions"}
          </button>
        )}
        {showAll && sorted.length > 3 && (
          <button type="button" onClick={() => setShowAll(false)} className="self-start font-mono text-[12px] text-muted underline underline-offset-4 hover:text-ink">
            Show fewer
          </button>
        )}
        <div aria-live="polite">{error && <FormError>{error}</FormError>}</div>
      </div>
    </Card>
  );
}
