import { type ReactNode } from "react";

export function Container({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`mx-auto w-full max-w-[1180px] px-5 sm:px-8 ${className}`}>{children}</div>;
}

export function H2({ children }: { children: ReactNode }) {
  return <h2 className="text-[28px] leading-tight font-semibold tracking-[-0.025em] sm:text-[32px]">{children}</h2>;
}

/** Notched window with a hard shadow, used for the video and screenshots. */
export function Frame({ children, bar = true }: { children: ReactNode; bar?: boolean }) {
  return (
    <div className="hard-shadow">
      <div className="notch bg-ink p-[1px]">
        <div className="notch overflow-hidden bg-paper">
          {bar && (
            <div aria-hidden className="flex h-7 items-center gap-1.5 border-b border-hair bg-side px-3">
              <span className="size-[7px] bg-ink/25" />
              <span className="size-[7px] bg-ink/25" />
              <span className="size-[7px] bg-ink/25" />
            </div>
          )}
          {children}
        </div>
      </div>
    </div>
  );
}

/** The app is on the same host as this page (/login, /signup, ...); in development it is a separate server. */
const APP_URL = (import.meta.env.VITE_APP_URL as string | undefined) ?? (import.meta.env.DEV ? "http://localhost:5181" : "");

/** The app's own sign-in pages use the shared prefill account, so one account opens every app. */
export const SIGNUP_URL = `${APP_URL}/signup`;

export const LOGIN_URL = `${APP_URL}/login`;

export const HOME_URL = "https://prefill.here";

/** The main action: a solid pixel button. */
export function GetStarted({ children = "Get started for free", tone = "light", className = "" }: { children?: ReactNode; tone?: "light" | "dark"; className?: string }) {
  const dark = tone === "dark";
  return (
    <span className={`px-btn inline-block ${className}`} style={{ filter: `drop-shadow(2px 2px 0 ${dark ? "var(--color-paper)" : "var(--color-ink)"})` }}>
      <a href={SIGNUP_URL} className={`notch-sm inline-block px-5 py-2.5 text-[14px] font-medium ${dark ? "bg-paper text-ink" : "bg-ink text-paper"}`}>
        {children}
      </a>
    </span>
  );
}

export function SignIn({ tone = "light" }: { tone?: "light" | "dark" }) {
  return (
    <a href={LOGIN_URL} className={`text-[14px] font-medium underline decoration-2 underline-offset-4 ${tone === "dark" ? "decoration-paper/30 hover:decoration-paper" : "decoration-hair hover:decoration-ink"}`}>
      Sign in with prefill
    </a>
  );
}
