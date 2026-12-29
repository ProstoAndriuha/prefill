import { SuiteWordmark } from "../../../../prefill-web/src/SuiteWordmark";
import { APP_NAME, suiteAuth } from "./base";
import { useId, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from "react";

/** The standard loading mark: a small animated dither. Colour follows the text around it. */
export function Dither({ className = "size-4" }: { className?: string }) {
  return <span aria-hidden className={`dither-loader ${className}`} />;
}

/** A full-screen wait, used wherever a whole screen is loading. */
export function Loading({ label }: { label: string }) {
  return (
    <main role="status" aria-live="polite" className="grid min-h-dvh place-items-center px-4">
      <div className="flex flex-col items-center gap-5">
        <Dither className="size-14 text-ink [--px:3.5px]" />
        <p className="font-mono text-[13px] text-muted">
          {label}
          <span aria-hidden className="block-cursor ml-1.5" />
        </p>
      </div>
    </main>
  );
}

/** `tagClass` lets a narrow place hide the "Notes" tag. */
export function Logo({ tagClass = "" }: { tagClass?: string }) {
  return <SuiteWordmark product={APP_NAME} tagClass={tagClass} />;
}

type FieldProps = InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: ReactNode };

export function Field({ label, hint, className = "", type, ...input }: FieldProps) {
  const id = useId();
  const [show, setShow] = useState(false);
  const password = type === "password";
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-[13px] font-medium">
        {label}
      </label>
      {/* 1px border drawn as a notched wrapper: it turns black on focus. */}
      <div className="notch relative bg-hair p-[1px] transition-colors duration-100 focus-within:bg-ink">
        <input
          id={id}
          type={password ? (show ? "text" : "password") : type}
          aria-describedby={hint ? `${id}-hint` : undefined}
          {...input}
          className={`notch h-11 w-full bg-paper px-4 text-[15px] outline-none placeholder:text-muted/70 disabled:opacity-60 ${password ? "pr-16" : ""}`}
        />
        {password && (
          <button
            type="button"
            onClick={() => setShow((v) => !v)}
            aria-label={show ? "Hide password" : "Show password"}
            className="absolute right-3 top-1/2 -translate-y-1/2 font-mono text-[11.5px] text-muted hover:text-ink"
          >
            {show ? "Hide" : "Show"}
          </button>
        )}
      </div>
      {hint && (
        <p id={`${id}-hint`} className="mt-1.5 text-[12.5px] leading-[1.5] text-muted">
          {hint}
        </p>
      )}
    </div>
  );
}

export function Button({
  children,
  className = "",
  variant = "solid",
  busy = false,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "solid" | "plain"; busy?: boolean }) {
  const look = variant === "solid" ? "bg-ink text-paper" : "bg-paper text-ink";
  return (
    <span className={`px-btn ${className}`}>
      <button
        {...rest}
        disabled={disabled || busy}
        aria-busy={busy || undefined}
        className={`notch relative h-11 w-full whitespace-nowrap px-5 text-[14px] font-medium disabled:cursor-not-allowed ${busy ? "cursor-progress" : "disabled:opacity-50"} ${look}`}
      >
        {busy && <span aria-hidden className="dither-loader absolute inset-0 opacity-[0.16]" />}
        <span className="relative inline-flex items-center justify-center gap-2.5">
          {busy && <span aria-hidden className="dither-loader size-3.5" />}
          {children}
        </span>
      </button>
    </span>
  );
}

/** Outlined card with notched corners. */
export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`notch bg-ink p-[1px] ${className}`}>
      <div className="notch bg-paper">{children}</div>
    </div>
  );
}

export function FormError({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="border-l-2 border-ink py-0.5 pl-3 text-[13.5px] leading-[1.5]">
      {children}
    </p>
  );
}

/** Centered page for the signed-out screens. */
export function AuthPage({ title, subtitle, children, footer }: { title: string; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <main className="grid min-h-dvh place-items-center px-4 py-12">
      <div className="enter w-full max-w-[420px] [--enter-y:8px]">
        <div className="mb-8 flex justify-center">
          {suiteAuth ? <SuiteWordmark product="Account" /> : <Logo />}
        </div>
        <Card>
          <div className="p-7 sm:p-8">
            <h1 className="text-[24px] font-semibold tracking-tight">{title}</h1>
            {subtitle && <p className="mt-1.5 text-[14.5px] leading-[1.55] text-muted">{subtitle}</p>}
            <div className="mt-7">{children}</div>
          </div>
          <div aria-hidden className="dither-25 h-2 border-t border-hair" />
        </Card>
        {footer && <p className="mt-6 text-center text-[13.5px] text-muted">{footer}</p>}
      </div>
    </main>
  );
}
