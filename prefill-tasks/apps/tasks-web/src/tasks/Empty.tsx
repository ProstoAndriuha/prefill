import type { ReactNode } from "react";

/**
 * The shared empty-state panel for full screens: dotted paper, a pixel-art vignette,
 * one clear headline and at most two actions. Keeps every
 * empty Inbox, list, Today, Upcoming and Logbook screen feeling like part of the same desk.
 */
export function Empty({ art, title, text, action, celebrate }: { art: ReactNode; title: string; text: string; action?: ReactNode; celebrate?: boolean }) {
  return (
    <div className="task-empty relative shrink-0 overflow-hidden px-6 py-12 text-center max-md:mx-4 max-md:px-3 max-md:py-9">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-70 [background-image:radial-gradient(var(--color-hair)_1px,transparent_1.2px)] [background-size:14px_14px] [mask-image:radial-gradient(ellipse_at_center,black,transparent_76%)]"
      />
      <div className="relative mx-auto flex max-w-[440px] flex-col items-center">
        {celebrate ? <div className="task-today-celebration mb-5" aria-hidden>{art}</div> : <div aria-hidden="true" className="task-empty-symbol mb-5 flex items-center justify-center">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
            <rect x="4" y="3" width="16" height="18" rx="2" />
            <path d="m7 9 1.5 1.5L11 8m2 2h4m-10 5 1.5 1.5L11 14m2 2h4" />
          </svg>
        </div>}
        <h2 className="text-[28px] font-semibold leading-[1.1] tracking-[-0.035em] text-ink max-md:text-[24px]">{title}</h2>
        <p className="mt-2.5 max-w-[360px] text-[14.5px] leading-[1.6] text-muted">{text}</p>
        {action && <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">{action}</div>}
      </div>
    </div>
  );
}

const SHADOW = "drop-shadow-[4px_4px_0_var(--color-hair)]";

/** Empty Inbox: a pixel tray. */
export function InboxArt() {
  return (
    <svg width="156" height="112" viewBox="0 0 16 12" aria-hidden="true" shapeRendering="crispEdges" className={SHADOW}>
      <path d="M0 4h16v8H0z" fill="var(--color-ink)" />
      <path d="M1 5h14v6H1z" fill="var(--color-paper)" />
      <path
        d="M1 5h4v2H1zM11 5h4v2h-4zM5 7h6v1H5zM2 0h12v1H2zM2 1h1v3H2zM13 1h1v3h-1zM4 2h1v1H4zM6 2h1v1H6zM8 2h1v1H8zM10 2h1v1h-1z"
        fill="var(--color-ink)"
      />
    </svg>
  );
}

/** Today is clear: a blocky pixel sun over a quiet horizon. */
export function TodayArt() {
  return (
    <svg width="184" height="118" viewBox="0 0 34 22" aria-hidden="true" shapeRendering="crispEdges" className="text-ink">
      <g fill="currentColor">
        <path d="M15 5h4v1h-4zM13 6h8v1h-8zM12 7h10v4H12zM13 11h8v1h-8zM15 12h4v1h-4z" />
        <path d="M16 2h2v2h-2zM16 13h2v2h-2zM9 8h2v2H9zM23 8h2v2h-2zM11 3h2v2h-2zM21 3h2v2h-2zM11 12h2v2h-2zM21 12h2v2h-2z" />
        <path d="M3 17h28v1H3zM6 19h4v1H6zM12 19h6v1h-6zM22 19h5v1h-5z" />
        <path d="M4 4h1v3H4zM3 5h3v1H3zM28 11h1v3h-1zM27 12h3v1h-3zM29 3h1v1h-1zM2 13h1v1H2z" />
      </g>
    </svg>
  );
}

/** All done for today: a heavy pixel tick tile with sparkles. */
export function DoneArt() {
  return (
    <svg width="154" height="108" viewBox="0 0 22 15" aria-hidden="true" shapeRendering="crispEdges" className={SHADOW}>
      <g transform="translate(1 1)" fill="var(--color-hair)" opacity=".9">
        <path d="M5 1h12v13H5z" />
      </g>
      <g transform="translate(5 1)">
        <path d="M0 0h12v12H0z" fill="var(--color-ink)" />
        <path d="M2 6h1v1H2zM3 7h1v1H3zM4 8h1v2H4zM5 8h1v2H5zM6 7h1v2H6zM7 6h1v2H7zM8 5h1v2H8zM9 4h1v2H9zM10 3h1v1h-1z" fill="var(--color-paper)" />
        <path d="M5 6h1v1H5zM6 5h1v1H6zM7 4h1v1H7zM8 3h1v1H8z" fill="var(--color-paper)" />
      </g>
      <g fill="currentColor">
        <path d="M2 3h1v3H2zM1 4h3v1H1zM18 9h1v3h-1zM17 10h3v1h-3zM19 2h1v1h-1z" />
      </g>
    </svg>
  );
}

/** No list/tag results: a blank checklist sheet. */
export function BlankArt() {
  return (
    <svg width="164" height="110" viewBox="0 0 28 19" aria-hidden="true" shapeRendering="crispEdges" className="text-ink">
      <g fill="currentColor">
        {/* page outline with clipped pixel corners */}
        <path d="M7 2h14v1H7zM6 3h1v1H6zM21 3h1v1h-1zM5 4h1v11H5zM22 4h1v11h-1zM6 15h1v1H6zM21 15h1v1h-1zM7 16h14v1H7z" />
        {/* three checkboxes */}
        <path d="M8 5h3v1H8zM8 5h1v3H8zM10 5h1v3h-1zM8 7h3v1H8zM8 9h3v1H8zM8 9h1v3H8zM10 9h1v3h-1zM8 11h3v1H8zM8 13h3v1H8zM8 13h1v2H8zM10 13h1v2h-1zM8 14h3v1H8z" />
      </g>
      <g fill="var(--color-muted)" opacity=".55">
        <path d="M13 6h7v1h-7zM13 10h8v1h-8zM13 14h4v1h-4z" />
      </g>
      <g fill="currentColor">
        <path d="M24 4h1v3h-1zM23 5h3v1h-3zM2 9h1v3H2zM1 10h3v1H1zM24 14h1v1h-1z" />
      </g>
    </svg>
  );
}

/** Upcoming is empty: a pixel calendar page with no dates filled in. */
export function CalendarArt() {
  return (
    <svg width="172" height="112" viewBox="0 0 34 22" aria-hidden="true" shapeRendering="crispEdges" className="text-ink">
      <g fill="currentColor">
        {/* pegs and header */}
        <path d="M10 2h2v4h-2zM22 2h2v4h-2zM7 4h20v3H7z" />
        {/* page frame */}
        <path d="M6 7h1v12H6zM27 7h1v12h-1zM7 19h20v1H7z" />
        {/* day blocks */}
        <path d="M9 10h3v3H9zM14 10h3v3h-3zM19 10h3v3h-3zM24 10h2v3h-2zM9 15h3v2H9zM14 15h3v2h-3zM24 15h2v2h-2z" />
      </g>
      <g fill="var(--color-hair)">
        <path d="M19 15h3v2h-3z" />
      </g>
      <g fill="currentColor">
        <path d="M3 5h1v3H3zM2 6h3v1H2zM30 13h1v3h-1zM29 14h3v1h-3zM30 3h1v1h-1z" />
      </g>
    </svg>
  );
}

/** Logbook is empty: a closed pixel notebook with a bookmark and a tick. */
export function LogbookArt() {
  return (
    <svg width="176" height="114" viewBox="0 0 34 22" aria-hidden="true" shapeRendering="crispEdges" className="text-ink">
      <g transform="translate(1 1)" fill="var(--color-hair)" opacity=".8">
        <path d="M9 4h16v15H9z" />
      </g>
      <path fill="var(--color-paper)" d="M9 4h16v15H9z" />
      <g fill="currentColor">
        {/* cover with clipped pixel corners */}
        <path d="M10 3h14v1H10zM9 4h1v1H9zM24 4h1v1h-1zM8 5h1v12H8zM25 5h1v12h-1zM9 17h1v1H9zM24 17h1v1h-1zM10 18h14v1H10z" />
        {/* spine */}
        <path d="M11 4h2v14h-2z" />
        {/* check */}
        <path d="M15 10h2v2h-2zM17 12h2v2h-2zM19 10h2v2h-2zM21 8h2v2h-2z" />
        {/* bookmark ribbon */}
        <path d="M21 3h2v5h-2z" />
        {/* sparkles */}
        <path d="M4 4h1v3H4zM3 5h3v1H3zM28 12h1v3h-1zM27 13h3v1h-3zM29 4h1v1h-1zM3 14h1v1H3z" />
      </g>
    </svg>
  );
}
