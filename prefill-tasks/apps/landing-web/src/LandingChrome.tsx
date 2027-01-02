import { type ReactNode } from "react";
import { PRODUCT as P } from "./content";

export function Container({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`mx-auto w-full max-w-[1180px] px-5 sm:px-8 ${className}`}>{children}</div>;
}

export function H2({ children }: { children: ReactNode }) {
  return <h2 className="text-[28px] leading-tight font-semibold tracking-[-0.025em] sm:text-[32px]">{children}</h2>;
}

export /** Notched window with a hard shadow, used for the video and screenshots. */
function Frame({ children, bar = true }: { children: ReactNode; bar?: boolean }) {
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

export /** The app is on the same host as this page (/login, /signup, ...); in development it is a separate server. */
const APP_URL = (import.meta.env.VITE_APP_URL as string | undefined) ?? (import.meta.env.DEV ? P.devAppUrl : "");

export /** The app's own sign-in pages use the shared prefill account, so one account opens every app. */
const SIGNUP_URL = `${APP_URL}/signup`;

export const LOGIN_URL = `${APP_URL}/login`;

export const HOME_URL = "https://prefill.here";

export /** The main action: a solid pixel button. */
function GetStarted({ children = "Get started for free", tone = "light", className = "" }: { children?: ReactNode; tone?: "light" | "dark"; className?: string }) {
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

export /* ── header ──────────────────────────────────────────────────────── */

const REPO_URL = P.repo;

export function GitHubIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden fill="currentColor">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

export function Logo() {
  return (
    <span className="flex items-center gap-2">
      <a href={HOME_URL} className="flex items-center gap-2" aria-label="prefill home">
        <img src="/favicon.svg" alt="" width={20} height={20} className="[image-rendering:pixelated]" />
        <span className="text-[16px] font-semibold tracking-tight">prefill</span>
      </a>
      <span aria-current="page" className="text-[16px] font-semibold tracking-tight text-muted transition-colors duration-100 hover:text-ink">
        {P.name}
      </span>
    </span>
  );
}

export function Header() {
  return (
    <header className="sticky top-0 z-40 border-b border-hair bg-paper/90 backdrop-blur-sm">
      <Container className="flex h-14 items-center justify-between gap-6">
        <Logo />
        <div className="flex items-center gap-6">
          <nav aria-label="Sections" className="hidden items-center gap-6 md:flex">
            <a href="#pricing" className="text-[13px] text-muted transition-colors duration-100 hover:text-ink">
              Pricing
            </a>
            <a href="#hosting" className="text-[13px] text-muted transition-colors duration-100 hover:text-ink">
              Self-hosting
            </a>
            <a href="#faq" className="text-[13px] text-muted transition-colors duration-100 hover:text-ink">
              FAQ
            </a>
          </nav>
          <a
            href={REPO_URL}
            target="_blank"
            rel="noreferrer"
            aria-label="Source code on GitHub"
            title="Source code on GitHub"
            className="notch-sm grid size-8 place-items-center text-ink transition-colors duration-100 hover:bg-side"
          >
            <GitHubIcon />
          </a>
          <a href={LOGIN_URL} className="hidden text-[13px] text-muted transition-colors duration-100 hover:text-ink sm:inline">
            Sign in
          </a>
          <span className="px-btn" style={{ filter: "drop-shadow(2px 2px 0 var(--color-ink))" }}>
            <a href={SIGNUP_URL} className="notch-sm inline-block bg-ink px-3.5 py-1.5 text-[13px] font-medium text-paper">
              Get started free
            </a>
          </span>
        </div>
      </Container>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="py-10">
      <Container className="flex flex-col gap-3 text-[13px] text-muted sm:flex-row sm:items-center sm:justify-between">
        <Logo />
        <nav aria-label="Footer" className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <a href={`${APP_URL}/terms`} className="transition-colors duration-100 hover:text-ink">Terms</a>
          <a href={`${APP_URL}/privacy`} className="transition-colors duration-100 hover:text-ink">Privacy</a>
          <a href={HOME_URL} className="transition-colors duration-100 hover:text-ink">All apps</a>
        </nav>
        <a href={REPO_URL} target="_blank" rel="noreferrer" className="flex items-center gap-2 transition-colors duration-100 hover:text-ink">
          <GitHubIcon size={15} />
          Source on GitHub
        </a>
      </Container>
    </footer>
  );
}
