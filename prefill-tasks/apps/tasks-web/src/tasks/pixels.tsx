import { ChevronDown } from "../../../../../prefill-web/src/shared/ChevronDown";

/** The pixel icons from the Tasks design. Each draws in the current text colour. */

type P = { size?: number; className?: string; label?: string };

function Px({ view, d, size = 14, className = "", label }: P & { view: number; d: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${view} ${view}`}
      shapeRendering="crispEdges"
      className={`flex-none ${className}`}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <path d={d} fill="currentColor" fillRule="evenodd" />
    </svg>
  );
}

export const VIEW_ICONS = {
  inbox: "M1 2h12v10H1zM2 3v4h3v1h4V7h3V3z",
  today: "M1 2h12v11H1zM2 5v7h10V5zM3 0h2v3H3zM9 0h2v3H9zM5 7h4v3H5z",
  upcoming: "M1 2h12v11H1zM2 5v7h10V5zM3 0h2v3H3zM9 0h2v3H9zM3 7h2v2H3zM6 7h2v2H6zM9 7h2v2H9zM3 10h2v1H3z",
  calendar: "M1 2h12v11H1zM2 5v7h10V5zM3 0h2v3H3zM9 0h2v3H9zM3 7h4v4H3z",
  logbook: "M1 1h12v12H1zM2 2v10h10V2zM3 7h1v1H3zM4 8h1v1H4zM5 9h1v1H5zM6 8h1v1H6zM7 7h1v1H7zM8 6h1v1H8zM9 5h1v1H9zM10 4h1v1h-1z",
};

export const ViewIcon = ({ name, ...p }: P & { name: keyof typeof VIEW_ICONS }) => <Px view={14} d={VIEW_ICONS[name]} {...p} />;

/** The app's mark: a box with a tick, on ink. */
export function Mark({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 10 10" aria-hidden shapeRendering="crispEdges" className="flex-none">
      <path d="M0 0h10v10H0z" fill="var(--color-ink)" />
      <path d="M2 2h6v1H2zM2 7h6v1H2zM2 3h1v4H2zM7 3h1v4H7zM3 5h1v1H3zM4 6h1v1H4zM5 4h1v2H5z" fill="var(--color-paper)" />
    </svg>
  );
}

export const Plus = (p: P) => <Px view={12} d="M5 1h2v10H5zM1 5h10v2H1z" size={12} {...p} />;
export const Collapse = (p: P) => <Px view={14} d="M1 1h12v12H1zM2 2v10h3V2zM6 2v10h6V2z" {...p} />;
export const Gear = (p: P) => <Px view={14} d="M6 0h2v2h2v1h1v1h2v2h-1v2h1v2h-2v1h-1v1H8v2H6v-2H4v-1H3v-1H1V8h1V6H1V4h2V3h1V2h2zM6 5v4h2V5z" {...p} />;
export const Search = (p: P) => <Px view={8} d="M2 0h3v1H2zM1 1h1v1H1zM5 1h1v1H5zM0 2h1v3H0zM6 2h1v3H6zM1 5h1v1H1zM5 5h1v1H5zM2 6h3v1H2zM6 6h1v1H6zM7 7h1v1H7z" size={18} {...p} />;
export const Back = (p: P) => <Px view={5} d="M3 0h1v1H3zM2 1h1v1H2zM1 2h1v1H1zM2 3h1v1H2zM3 4h1v1H3z" size={10} {...p} />;
export const Chevron = (p: P) => <Px view={10} d="M3 1h1v8H3zM4 2h1v6H4zM5 3h1v4H5zM6 4h1v2H6z" size={10} {...p} />;
export const Up = (p: P) => <Px view={10} d="M4 3h2v1H4zM3 4h4v1H3zM2 5h6v1H2zM1 6h8v1H1z" size={10} {...p} />;
export const Down = (p: P) => <ChevronDown size={14} {...p} />;
export const Clock = (p: P) => <Px view={12} d="M5 0h2v1H5zM3 1h1v1H3zM8 1h1v1H8zM2 2h1v1H2zM9 2h1v1H9zM1 3h1v2H1zM10 3h1v2h-1zM0 5h1v2H0zM11 5h1v2h-1zM1 8h1v1H1zM10 8h1v1h-1zM2 9h1v1H2zM9 9h1v1H9zM3 10h1v1H3zM8 10h1v1H8zM5 11h2v1H5zM5 3h1v3h3v1H5z" size={11} {...p} />;
export const Repeat = (p: P) => <Px view={12} d="M2 2h7v1H2zM2 3h1v3H2zM8 0h1v1h1v1h1v1h-1v1H9v1H8zM3 9h7v1H3zM9 6h1v3H9zM3 7h1v4H3V10H2V9H1V8h1V7z" size={12} {...p} />;
export const Menu = (p: P) => <Px view={14} d="M2 6h2v2H2zM6 6h2v2H6zM10 6h2v2h-2z" size={16} {...p} />;
export const Close = (p: P) => <Px view={10} d="M1 1h2v1H1zM2 2h2v1H2zM3 3h4v1H3zM4 4h2v2H4zM3 6h4v1H3zM2 7h2v1H2zM1 8h2v1H1zM7 1h2v1H7zM6 2h2v1H6zM6 7h2v1H6zM7 8h2v1H7z" size={12} {...p} />;

/** The pixel tick inside a done checkbox. */
export function Tick({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 8 8" aria-hidden shapeRendering="crispEdges">
      <path d="M1 4h1v1H1zM2 5h1v1H2zM3 4h1v1H3zM4 3h1v1H4zM5 2h1v1H5zM6 1h1v1H6z" fill="var(--color-paper)" />
    </svg>
  );
}

/** Priority as one to three stepped bars; the unset ones are drawn faint. */
export function PriorityBars({ level, size = 12 }: { level: number; size?: number }) {
  const on = "var(--color-ink)";
  const off = "var(--color-off)";
  return (
    <svg width={size} height={size} viewBox="0 0 12 12" role="img" aria-label={level ? `Priority ${level}` : "No priority"} shapeRendering="crispEdges" className="flex-none">
      <path d="M1 8h2v3H1z" fill={level >= 1 ? on : off} />
      <path d="M5 5h2v6H5z" fill={level >= 2 ? on : off} />
      <path d="M9 2h2v9H9z" fill={level >= 3 ? on : off} />
    </svg>
  );
}

/** A list's swatch: a little square of its pixel pattern. */
export function Swatch({ pattern, size = 14 }: { pattern: string; size?: number }) {
  return <span aria-hidden className="flex-none border border-ink bg-paper" style={{ width: size, height: size, background: `${pattern}`, backgroundColor: "var(--color-paper)" }} />;
}

/** Distinct icons for task metadata: metadata items each get a recognisable shape, not a lookalike dot. */
export const Bell = (p: P) => <Px view={12} d="M5 0h2v1H5zM4 1h4v1H4zM3 2h1v1H3zM8 2h1v1H8zM5 2h2v1H5zM2 4h1v4H2zM9 4h1v4H9zM3 3h1v1H3zM8 3h1v1H8zM3 7h6v1H3zM1 8h10v1H1zM5 9h2v1H5zM4 10h4v1H4z" {...p} />;
export const CalendarDays = (p: P) => <Px view={12} d="M2 2h8v8H2zM3 5h6v4H3zM3 0h1v3H3zM8 0h1v3H8zM2 2h8v1H2zM4 6h1v1H4zM7 6h1v1H7zM4 8h1v1H4z" {...p} />;
export const Hourglass = (p: P) => <Px view={12} d="M2 1h8v1H2zM2 10h8v1H2zM3 2h1v2H3zM8 2h1v2H8zM4 3h4v1H4zM5 4h2v1H5zM4 5h4v1H4zM3 7h1v2H3zM8 7h1v2H8zM4 8h4v1H4zM5 9h2v1H5z" {...p} />;
export const Flag = (p: P) => <Px view={12} d="M3 1h1v10H3zM4 1h6v1H4zM4 2h5v1H4zM4 3h6v1H4zM4 4h5v1H4zM4 5h6v1H4zM4 6h5v1H4z" {...p} />;
export const Paperclip = (p: P) => <Px view={12} d="M4 1h4v1H4zM8 2h1v5H8zM3 2h1v7H3zM4 9h4v1H4zM9 7h1v2H9zM2 3h1v5H2zM5 3h2v3H5z" {...p} />;
export const TagIcon = (p: P) => <Px view={12} d="M2 2h5l3 3-4 4-4-4zM3 3h2v2H3z" {...p} />;
export const FolderSmall = (p: P) => <Px view={12} d="M1 3h4l1 1h5v6H1zM2 4v5h8V5H6L5 4z" {...p} />;
