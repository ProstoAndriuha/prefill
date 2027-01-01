/**
 * Crisp 16×16 Material/Google-Sheets-style SVG toolbar icons for Prefill Sheets.
 * Uniform optical box, centered baseline, and clean 1.6px stroke weight.
 */
export function SheetIcon({
  name,
  size = 16,
}: {
  name:
    | "undo"
    | "redo"
    | "print"
    | "painter"
    | "decDecimal"
    | "incDecimal"
    | "bold"
    | "italic"
    | "underline"
    | "strike"
    | "textColor"
    | "fill"
    | "borders"
    | "merge"
    | "wrap"
    | "clearFmt"
    | "link"
    | "table"
    | "condFmt"
    | "sortAsc"
    | "sortDesc"
    | "chart"
    | "search"
    | "keyboard"
    | "autoFit"
    | "sigma";
  size?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {name === "undo" && (
        <>
          <path d="M4.5 6.5H10a3.25 3.25 0 1 1 0 6.5H7.5" />
          <path d="M6.8 4 4.2 6.5 6.8 9" />
        </>
      )}
      {name === "redo" && (
        <>
          <path d="M11.5 6.5H6a3.25 3.25 0 1 0 0 6.5h2.5" />
          <path d="M9.2 4 11.8 6.5 9.2 9" />
        </>
      )}
      {name === "print" && (
        <>
          <path d="M4.5 5.5V2.5h7v3" />
          <rect x="2.5" y="5.5" width="11" height="5.5" rx="1" />
          <path d="M4.5 9.5h7v4h-7z" fill="var(--edit-page, var(--paper))" />
        </>
      )}
      {name === "painter" && (
        <>
          <rect x="3" y="2" width="8.5" height="3.8" rx="0.8" />
          <path d="M11.5 3.9H13v3.3H7.5v2.3" />
          <rect x="6.25" y="9.5" width="2.5" height="4.5" rx="0.8" />
        </>
      )}
      {name === "decDecimal" && (
        <>
          <circle cx="3.2" cy="8.8" r="0.7" fill="currentColor" stroke="none" />
          <rect x="5.4" y="3.2" width="3.6" height="6.2" rx="1.8" strokeWidth="1.4" />
          <path d="M10.5 12.2H4.2M6 10.6 4.2 12.2 6 13.8" strokeWidth="1.35" />
        </>
      )}
      {name === "incDecimal" && (
        <>
          <circle cx="2.2" cy="8.8" r="0.65" fill="currentColor" stroke="none" />
          <rect x="4.1" y="3.4" width="3.1" height="5.8" rx="1.5" strokeWidth="1.35" />
          <rect x="8.8" y="3.4" width="3.1" height="5.8" rx="1.5" strokeWidth="1.35" />
          <path d="M4.2 12.2h6.3M8.7 10.6l1.8 1.6-1.8 1.6" strokeWidth="1.35" />
        </>
      )}
      {name === "bold" && (
        <path
          d="M4.5 3.2h4.1a2.3 2.3 0 0 1 0 4.6H4.5V3.2Zm0 4.6h4.6a2.5 2.5 0 0 1 0 5H4.5V7.8Z"
          strokeWidth="1.85"
        />
      )}
      {name === "italic" && (
        <>
          <line x1="7" y1="3.2" x2="11.5" y2="3.2" />
          <line x1="4.5" y1="12.8" x2="9" y2="12.8" />
          <line x1="9.3" y1="3.2" x2="6.7" y2="12.8" />
        </>
      )}
      {name === "underline" && (
        <>
          <path d="M4.5 3v4.7a3.5 3.5 0 0 0 7 0V3" />
          <line x1="3.5" y1="13.2" x2="12.5" y2="13.2" />
        </>
      )}
      {name === "strike" && (
        <>
          <path d="M11.4 4.8c-.4-1.1-1.5-1.8-3.3-1.8-1.9 0-3.1.9-3.1 2.2 0 1.2.9 1.9 2.7 2.3" />
          <path d="M4.5 11.2c.5 1.1 1.7 1.8 3.6 1.8 2 0 3.4-.9 3.4-2.4 0-.7-.3-1.3-.9-1.7" />
          <line x1="2.5" y1="8" x2="13.5" y2="8" />
        </>
      )}
      {name === "textColor" && (
        <>
          <path d="M4.3 11.2 8 2.5l3.7 8.7" />
          <line x1="5.6" y1="8.4" x2="10.4" y2="8.4" />
        </>
      )}
      {name === "fill" && (
        <>
          <path d="M3 7.6 7.5 3.1l4.1 4.1-4.5 4.5a1.1 1.1 0 0 1-1.6 0L3 9.2a1.1 1.1 0 0 1 0-1.6Z" />
          <path d="M6 1.8 7.7 3.5" />
          <path d="M12.8 9.2c.7.9.8 1.5.8 1.9a1 1 0 0 1-2 0c0-.4.1-1 1.2-1.9Z" fill="currentColor" stroke="none" />
        </>
      )}
      {name === "borders" && (
        <>
          <rect x="2.5" y="2.5" width="11" height="11" rx="0.6" />
          <line x1="8" y1="2.5" x2="8" y2="13.5" />
          <line x1="2.5" y1="8" x2="13.5" y2="8" />
        </>
      )}
      {name === "merge" && (
        <>
          <rect x="2" y="3" width="12" height="10" rx="0.8" />
          <path d="M5.5 8h5M5.5 8l1.6-1.6M5.5 8l1.6 1.6M10.5 8 8.9 6.4M10.5 8 8.9 9.6" />
        </>
      )}
      {name === "wrap" && (
        <>
          <line x1="2.5" y1="3.5" x2="13.5" y2="3.5" />
          <path d="M2.5 8h8.5a2 2 0 0 1 0 4H8.5" />
          <path d="M10.2 10.3 8.3 12l1.9 1.7" />
          <line x1="2.5" y1="12" x2="5.5" y2="12" />
        </>
      )}
      {name === "clearFmt" && (
        <>
          <path d="M4.2 3.2h8.3M8.8 3.2 6.3 12.8" />
          <line x1="2.5" y1="13.5" x2="13.5" y2="2.5" />
        </>
      )}
      {name === "link" && (
        <>
          <path d="M6.6 9.4a2.7 2.7 0 0 0 3.8 0l2.1-2.1a2.7 2.7 0 0 0-3.8-3.8L7.5 4.7" />
          <path d="M9.4 6.6a2.7 2.7 0 0 0-3.8 0L3.5 8.7a2.7 2.7 0 1 0 3.8 3.8l1.2-1.2" />
        </>
      )}
      {name === "table" && (
        <>
          <rect x="2" y="2.5" width="12" height="11" rx="1" />
          <line x1="2" y1="6" x2="14" y2="6" />
          <line x1="6" y1="6" x2="6" y2="13.5" />
          <line x1="10" y1="6" x2="10" y2="13.5" />
          <line x1="2" y1="9.75" x2="14" y2="9.75" />
        </>
      )}
      {name === "condFmt" && (
        <>
          <rect x="2" y="2.5" width="12" height="3" rx="0.6" />
          <rect x="2" y="6.75" width="8.5" height="3" rx="0.6" />
          <rect x="2" y="11" width="5" height="2.5" rx="0.6" />
        </>
      )}
      {name === "sortAsc" && (
        <>
          <path d="M4.5 3v10M2.5 11l2 2 2-2" />
          <path d="M9 4.5h4.5M9 8h3.2M9 11.5h2" />
        </>
      )}
      {name === "sortDesc" && (
        <>
          <path d="M4.5 13V3M2.5 5l2-2 2 2" />
          <path d="M9 4.5h4.5M9 8h3.2M9 11.5h2" />
        </>
      )}
      {name === "chart" && (
        <>
          <rect x="2.5" y="8.5" width="2.5" height="5" rx="0.4" />
          <rect x="6.75" y="5.5" width="2.5" height="8" rx="0.4" />
          <rect x="11" y="2.5" width="2.5" height="11" rx="0.4" />
        </>
      )}
      {name === "search" && (
        <>
          <circle cx="7" cy="7" r="4.25" />
          <line x1="10.2" y1="10.2" x2="13.5" y2="13.5" />
        </>
      )}
      {name === "keyboard" && (
        <>
          <rect x="1.75" y="3.5" width="12.5" height="9" rx="1.2" />
          <line x1="4.25" y1="6.5" x2="5.25" y2="6.5" />
          <line x1="7.5" y1="6.5" x2="8.5" y2="6.5" />
          <line x1="10.75" y1="6.5" x2="11.75" y2="6.5" />
          <line x1="5" y1="10" x2="11" y2="10" />
        </>
      )}
      {name === "autoFit" && (
        <>
          <line x1="2.5" y1="3" x2="2.5" y2="13" />
          <line x1="13.5" y1="3" x2="13.5" y2="13" />
          <path d="M5 8h6M5 8l1.8-1.8M5 8l1.8 1.8M11 8 9.2 6.2M11 8 9.2 9.8" />
        </>
      )}
      {name === "sigma" && (
        <path d="M12.2 3.2H4.2L8.8 8l-4.6 4.8h8" />
      )}
    </svg>
  );
}
