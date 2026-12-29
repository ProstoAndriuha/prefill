import { useState, type FormEvent } from "react";
import { api, errorMessage, type Me } from "../api";
import { vault } from "../crypto/client";
import { AuthPage, Button, Field, FormError } from "../ui";
import { APP_NAME, appPath, suiteAuth } from "../base";

export function Login({ onDone, goSignup, goRecover }: { onDone: (me: Me) => void; goSignup: () => void; goRecover: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const kdf = await api.prelogin(email);
      const authKey = await vault.deriveLogin(password, kdf);
      const me = await api.login(email, authKey);
      if (!(await vault.unlock(me.keys.wrapped_account_key))) throw new Error("unlock");
      onDone(me);
    } catch (err) {
      vault.lock();
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <AuthPage
      title={suiteAuth ? "Sign in to Prefill" : `Sign in to prefill ${APP_NAME}`}
      subtitle="Your password unlocks your workspace in this browser. We never see it."
      footer={
        <>
          New here?{" "}
          <a
            href={appPath("/signup")}
            onClick={(e) => {
              e.preventDefault();
              goSignup();
            }}
            className="font-medium text-ink underline decoration-hair decoration-2 underline-offset-4 hover:decoration-ink"
          >
            Create an account
          </a>
        </>
      }
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label="Email" type="email" name="email" autoComplete="username" inputMode="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
        <Field label="Password" type="password" name="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        <a
          href={appPath("/recover")}
          onClick={(e) => {
            e.preventDefault();
            goRecover();
          }}
          className="-mt-2 self-start text-[13px] text-muted underline decoration-hair decoration-2 underline-offset-4 hover:text-ink hover:decoration-ink"
        >
          Forgot your password?
        </a>
        <div aria-live="polite">{error && <FormError>{error}</FormError>}</div>
        <Button type="submit" busy={busy}>
          {busy ? "Unlocking…" : "Sign in"}
        </Button>
      </form>
    </AuthPage>
  );
}
