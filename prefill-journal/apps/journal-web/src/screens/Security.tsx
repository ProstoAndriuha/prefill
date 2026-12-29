import { useState, type FormEvent, type ReactNode } from "react";
import { appPath } from "../base";
import { useEffect } from "react";
import { api, errorMessage, type DeviceSession, type Me } from "../api";
import { PlanCard } from "../../../../../prefill-web/src/shared/PlanCard";
import { vault, type RecoveryKeyChange } from "../crypto/client";
import { Button, Card, Field, FormError, Logo } from "../ui";
import { RecoveryStep } from "./RecoveryStep";

const MIN_PASSWORD = 10;

function Notice({ children }: { children: ReactNode }) {
  return <p role="status" className="border-l-2 border-ink py-0.5 pl-3 text-[13.5px] leading-[1.5]">{children}</p>;
}

/** Password and recovery key. Both ask for the current password again. */
export function Security({ me, section, onBack, onChanged, onSignedOut }: { me: Me; /** Scroll to this part: password, recovery, plan, email, devices, delete. */ section?: string; onBack: () => void; onChanged: (me: Me) => void; onSignedOut: () => void }) {
  useEffect(() => {
    if (section) document.getElementById(section)?.scrollIntoView({ block: "start" });
  }, [section]);
  return (
    <div className="enter-fade min-h-dvh">
      <header className="border-b border-hair">
        <div className="mx-auto flex h-14 max-w-[880px] items-center justify-between gap-4 px-5">
          <Logo />
          <button onClick={onBack} className="text-[13px] font-medium underline decoration-hair decoration-2 underline-offset-4 hover:decoration-ink">
            Back to your journals
          </button>
        </div>
      </header>
      <main className="mx-auto max-w-[880px] px-5 py-12">
        <h1 className="text-[28px] font-semibold tracking-tight">Account</h1>
        <p className="mt-2 text-[15px] text-muted">{me.user.email}</p>
        <div className="mt-10 flex max-w-[560px] flex-col gap-8">
          <ChangeEmail me={me} />
          <div>
            <Button type="button" variant="plain" onClick={onSignedOut}>
              Sign out on this device
            </Button>
          </div>
          <ChangePassword me={me} onChanged={onChanged} />
          <Devices onSignedOut={onSignedOut} />
          <RecoveryKey me={me} onChanged={onChanged} />
          <PlanCard me={me} api={api} describeError={errorMessage} onChanged={onChanged} onBack={onBack} />
          <DeleteAccount me={me} />
        </div>
      </main>
    </div>
  );
}

function ChangePassword({ me, onChanged }: { me: Me; onChanged: (me: Me) => void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setDone(false);
    if (next.length < MIN_PASSWORD) return setError(`Use at least ${MIN_PASSWORD} characters.`);
    if (next !== confirm) return setError("The new passwords don't match.");
    setBusy(true);
    setError(null);
    try {
      const change = await vault.changePassword(current, me.kdf, me.keys.wrapped_account_key, next);
      if (!change) {
        setError("Your current password is wrong.");
      } else {
        await api.changePassword(change);
        const latest = await api.me();
        if (latest) onChanged(latest);
        setCurrent("");
        setNext("");
        setConfirm("");
        setDone(true);
      }
    } catch (err) {
      setError(errorMessage(err));
    }
    setBusy(false);
  }

  return (
    <Card>
      <form onSubmit={submit} className="flex flex-col gap-4 p-6">
        <h2 id="password" className="scroll-mt-6 text-[17px] font-semibold">Change password</h2>
        <p className="text-[13.5px] leading-[1.55] text-muted">Your journals aren't re-encrypted, and your recovery key keeps working. Other devices are logged out.</p>
        <input type="text" name="email" autoComplete="username" value={me.user.email} readOnly hidden />
        <Field label="Current password" type="password" name="current-password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} />
        <Field label="New password" type="password" name="new-password" autoComplete="new-password" required minLength={MIN_PASSWORD} value={next} onChange={(e) => setNext(e.target.value)} hint={`${MIN_PASSWORD}+ characters.`} />
        <Field label="Confirm new password" type="password" name="confirm-password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        <div aria-live="polite">
          {error && <FormError>{error}</FormError>}
          {done && <Notice>Password changed. Other devices have been logged out.</Notice>}
        </div>
        <Button type="submit" busy={busy}>
          {busy ? "Changing…" : "Change password"}
        </Button>
      </form>
    </Card>
  );
}

function RecoveryKey({ me, onChanged }: { me: Me; onChanged: (me: Me) => void }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<RecoveryKeyChange | null>(null);
  const [done, setDone] = useState(false);

  async function make(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      const change = await vault.newRecoveryKey(password, me.kdf, me.keys.wrapped_account_key);
      if (change) setPending(change);
      else setError("Your password is wrong.");
    } catch (err) {
      setError(errorMessage(err));
    }
    setBusy(false);
  }

  async function save() {
    if (!pending || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.rotateRecoveryKey(pending);
      const latest = await api.me();
      if (latest) onChanged(latest);
      setPending(null);
      setPassword("");
      setDone(true);
    } catch (err) {
      setError(errorMessage(err));
    }
    setBusy(false);
  }

  if (pending) {
    return (
      <RecoveryStep
        title="Save your new recovery key"
        subtitle="Your old recovery key stops working as soon as you continue."
        recoveryKey={pending.recoveryKey}
        email={me.user.email}
        actionLabel="Use this recovery key"
        busyLabel="Saving…"
        busy={busy}
        error={error}
        onConfirm={save}
        onBack={() => setPending(null)}
      />
    );
  }

  return (
    <Card>
      <form onSubmit={make} className="flex flex-col gap-4 p-6">
        <h2 id="recovery" className="scroll-mt-6 text-[17px] font-semibold">Recovery key</h2>
        {me.user.recovery_key_set ? (
          <p className="text-[13.5px] leading-[1.55] text-muted">Lost your recovery key, or think someone saw it? Make a new one. The old one stops working.</p>
        ) : (
          <p className="border-l-2 border-ink py-0.5 pl-3 text-[13.5px] leading-[1.55]">You don't have a working recovery key yet. Without one, a forgotten password means your journals can't be opened. Make one now.</p>
        )}
        <Field label="Your password" type="password" name="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        <div aria-live="polite">
          {error && <FormError>{error}</FormError>}
          {done && <Notice>New recovery key saved. The old one no longer works.</Notice>}
        </div>
        <Button type="submit" variant="plain" busy={busy}>
          {busy ? "Checking…" : "Make a new recovery key"}
        </Button>
      </form>
    </Card>
  );
}

/** The price shown for a paid plan; a price of zero means it hasn't been set yet, not that the plan is free. */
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

/** Changing the address needs the password and a link opened from the NEW address. */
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

const ago = (iso: string) => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 90) return "just now";
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 129600) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
};

/** Every browser signed in to this account, with a way to sign each one out. */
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
