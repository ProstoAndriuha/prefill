import { useCallback, useEffect, useState } from "react";
import { api, SESSION_ENDED, type Me } from "./api";
import { appPath, routePath } from "./base";
import { vault } from "./crypto/client";
import { handedKey } from "./handoff";
import { clearAllCaches, consumePrefetchedMe, getSharedMe, setSharedMe } from "../../../../prefill-web/src/spa";
import { Legal } from "./screens/legal-routes";
import { Login } from "./screens/Login";
import { Loading } from "./ui";
import { Recover } from "./screens/Recover";
import { Security } from "./screens/Security";
import { Desk } from "./screens/Desk";
import { Signup } from "./screens/Signup";
import { Unlock } from "./screens/Unlock";
import { VerifyEmail } from "./screens/VerifyEmail";
import { VerifyLink } from "./screens/VerifyLink";

type State =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "anon" }
  /** Signed in, but the keys aren't in memory (a reload). */
  | { kind: "locked"; me: Me }
  | { kind: "ready"; me: Me };

type Page = "login" | "signup" | "recover";

const pageFromPath = (): Page => (routePath() === "/signup" ? "signup" : routePath() === "/recover" ? "recover" : "login");

export function App() {
  // The emailed link works without a session, so it is handled before any account state.
  const route = routePath();
  if (route === "/terms") return <Legal which="terms" />;
  if (route === "/privacy") return <Legal which="privacy" />;
  if (route === "/confirm-email") return <VerifyLink kind="email-change" />;
  return route === "/verify" ? <VerifyLink /> : <Main />;
}

function Main() {
  const [state, setState] = useState<State>(() => {
    const cached = getSharedMe();
    return cached ? { kind: "ready", me: cached } : { kind: "loading" };
  });
  const [page, setPage] = useState<Page>(pageFromPath);
  // Coming back from the payment page: show the account, and wait a moment for the plan to change.
  const returned = new URLSearchParams(location.search).get("billing");
  const [view, setView] = useState<"home" | "security">(returned ? "security" : "home");
  const [section, setSection] = useState<string | undefined>(returned ? "plan" : undefined);
  /** Where "back" from the account screen goes: the desk, or Journal's settings it was opened from. */
  const [backTo, setBackTo] = useState<"desk" | "settings">("desk");
  // The desk reads it once when it opens; after that a later visit (say, after unlocking) starts on the desk.
  useEffect(() => {
    if (view === "home") setBackTo("desk");
  }, [view]);

  useEffect(() => {
    const onPop = () => setPage(pageFromPath());
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, []);

  // Signed out from another device: keys out of memory, back to the login screen.
  useEffect(() => {
    const ended = () => {
      clearAllCaches();
      void vault.lock();
      history.replaceState(null, "", appPath("/login"));
      setPage("login");
      setView("home");
      setState((s) => (s.kind === "anon" ? s : { kind: "anon" }));
    };
    addEventListener(SESSION_ENDED, ended);
    return () => removeEventListener(SESSION_ENDED, ended);
  }, []);

  const load = useCallback(() => {
    const existingMe = getSharedMe();
    if (!existingMe) setState({ kind: "loading" });
    (async () => {
      if (existingMe) {
        if (await vault.isUnlocked()) {
          setState({ kind: "ready", me: existingMe });
          api.me().then((fresh) => {
            if (!fresh) { clearAllCaches(); setState({ kind: "anon" }); }
            else { setSharedMe(fresh); setState((s) => (s.kind === "ready" ? { kind: "ready", me: fresh } : s)); }
          }).catch(() => {});
          return;
        }
        const key = handedKey();
        if (key && (await vault.adoptAccountKey(key, existingMe.keys.wrapped_private_key))) {
          setState({ kind: "ready", me: existingMe });
          api.me().then((fresh) => {
            if (!fresh) { clearAllCaches(); setState({ kind: "anon" }); }
            else { setSharedMe(fresh); setState((s) => (s.kind === "ready" ? { kind: "ready", me: fresh } : s)); }
          }).catch(() => {});
          return;
        }
      }
      try {
        const prefetched = consumePrefetchedMe();
        const me = (prefetched ? await prefetched : null) ?? await api.me();
        if (!me) { clearAllCaches(); return setState({ kind: "anon" }); }
        setSharedMe(me);
        if (await vault.isUnlocked()) return setState({ kind: "ready", me });
        // Coming from another prefill app in this tab: it handed its unlocked account key over.
        const key = handedKey();
        if (key && (await vault.adoptAccountKey(key, me.keys.wrapped_private_key))) return setState({ kind: "ready", me });
        setState({ kind: "locked", me });
      } catch {
        setState({ kind: "error" });
      }
    })();
  }, []);

  useEffect(load, [load]);

  useEffect(() => {
    if (!returned) return;
    history.replaceState(null, "", location.pathname);
    if (returned !== "success") return;
    let tries = 0;
    const timer = setInterval(() => {
      api.me().then((me) => {
        if (me) setState((s) => (s.kind === "ready" && me.plan.id !== s.me.plan.id ? { kind: "ready", me } : s));
      }).catch(() => {});
      if (++tries >= 15) clearInterval(timer);
    }, 2000);
    return () => clearInterval(timer);
  }, [returned]);

  const go = (to: Page) => {
    history.pushState(null, "", appPath(to));
    setPage(to);
  };

  const logout = async () => {
    clearAllCaches();
    await vault.lock();
    await api.logout().catch(() => {});
    history.replaceState(null, "", appPath("/login"));
    setPage("login");
    setView("home");
    setState({ kind: "anon" });
  };

  switch (state.kind) {
    case "loading":
      return <Loading label="Loading" />;
    case "error":
      return (
        <main className="grid min-h-dvh place-items-center px-4 text-center text-[14.5px]">
          <div>
            <p>Couldn't reach the server.</p>
            <button onClick={load} className="mt-3 font-medium underline decoration-hair decoration-2 underline-offset-4 hover:decoration-ink">
              Try again
            </button>
          </div>
        </main>
      );
    case "anon": {
      const done = (me: Me) => {
        setSharedMe(me);
        history.replaceState(null, "", appPath("/"));
        setState({ kind: "ready", me });
      };
      if (page === "signup") return <Signup onDone={done} goLogin={() => go("login")} />;
      if (page === "recover") return <Recover onDone={done} goLogin={() => go("login")} />;
      return <Login onDone={done} goSignup={() => go("signup")} goRecover={() => go("recover")} />;
    }
    case "locked":
      return <Unlock me={state.me} onDone={() => setState({ kind: "ready", me: state.me })} onLogout={logout} />;
    case "ready": {
      const { me } = state;
      if (!me.user.email_verified) {
        return <VerifyEmail me={me} onVerified={(latest) => { setSharedMe(latest); setState({ kind: "ready", me: latest }); }} onLogout={logout} />;
      }
      const inSecurity = view === "security";
      return (
        <>
          <div style={inSecurity ? { display: "none" } : { display: "contents" }} aria-hidden={inSecurity || undefined}>
            <Desk
              me={me}
              onLogout={logout}
              onLock={() => {
                clearAllCaches(false);
                void vault.lock().then(() => setState({ kind: "locked", me }));
              }}
              startIn={backTo}
              onOpenSecurity={(to, from = "desk") => (setSection(to), setBackTo(from), setView("security"))}
            />
          </div>
          {inSecurity && (
            <Security
              me={me}
              section={section}
              onBack={() => setView("home")}
              onChanged={(latest) => { setSharedMe(latest); setState({ kind: "ready", me: latest }); }}
              onSignedOut={logout}
            />
          )}
        </>
      );
    }
  }
}
