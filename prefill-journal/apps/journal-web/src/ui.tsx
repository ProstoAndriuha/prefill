import { SuiteWordmark } from "../../../../prefill-web/src/SuiteWordmark";
import { useId, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from "react";
import { Icon, type IconName } from "./icons";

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

/** The journal mark: a ruled page with a spine and a ribbon, drawn on an 11px grid. */
export function Mark({ size = 22, inverted = false }: { size?: number; inverted?: boolean }) {
  const [ground, ink] = inverted ? ["var(--color-paper)", "var(--color-ink)"] : ["var(--color-ink)", "var(--color-paper)"];
  return (
    <svg width={size} height={size} viewBox="0 0 11 11" aria-hidden shapeRendering="crispEdges" className="flex-none">
      <path d="M0 0h11v11H0z" fill={ground} />
      <path d="M2 1h1v9H2zM4 2h5v1H4zM4 4h5v1H4zM4 6h3v1H4zM6 8h1v3H6z" fill={ink} />
    </svg>
  );
}

export function Logo({ tagClass = "" }: { tagClass?: string }) {
  return <SuiteWordmark product="Journal" tagClass={tagClass} />;
}

/** A square icon button, the same as in Notes. */
export function IconBtn({ icon, label, pressed, className = "", ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; label: string; pressed?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      {...rest}
      className={`flex size-8 shrink-0 items-center justify-center disabled:cursor-default disabled:opacity-35 pointer-coarse:size-10 ${pressed ? "bg-ink text-paper" : "text-muted enabled:hover:bg-hair/60 enabled:hover:text-ink"} ${className}`}
    >
      <Icon name={icon} />
    </button>
  );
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

/** Centred page for the signed-out screens. */
export function AuthPage({ title, subtitle, children, footer }: { title: string; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <main className="grid min-h-dvh place-items-center px-4 py-12">
      <div className="enter w-full max-w-[420px] [--enter-y:8px]">
        <div className="mb-8 flex justify-center">
          <Logo />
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

/** The design's small notched button, used in toolbars and headers. */
export function ToolButton({ primary = false, className = "", ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }) {
  const look = primary ? "bg-ink text-paper" : "bg-paper text-ink hover:bg-side";
  return (
    <button
      {...rest}
      className={`notch-sm inline-flex h-9 items-center justify-center gap-2 border border-ink px-3.5 text-[13.5px] font-medium whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-50 ${look} ${className}`}
    />
  );
}

export const Kbd = ({ children }: { children: ReactNode }) => <span className="kbd">{children}</span>;
