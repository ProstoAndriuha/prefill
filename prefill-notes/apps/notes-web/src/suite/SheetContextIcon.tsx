export function CtxIcon({ kind }: { kind: "cut" | "copy" | "paste" | "plus" | "trash" | "eyeOff" | "sortAsc" | "sortDesc" | "freeze" | "more" }) {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {kind === "cut" && (
        <>
          <circle cx="4.5" cy="12" r="2" />
          <circle cx="11.5" cy="12" r="2" />
          <path d="M5.8 10.4 11.5 2.5M10.2 10.4 4.5 2.5" />
        </>
      )}
      {kind === "copy" && (
        <>
          <rect x="5.5" y="5.5" width="8" height="8.5" rx="1.2" />
          <path d="M10.5 5.5V3.2A1.2 1.2 0 0 0 9.3 2H3.7A1.2 1.2 0 0 0 2.5 3.2v7.1a1.2 1.2 0 0 0 1.2 1.2H5.5" />
        </>
      )}
      {kind === "paste" && (
        <>
          <rect x="3" y="3.5" width="10" height="10.5" rx="1.2" />
          <path d="M6 2h4v2.5H6z" fill="var(--edit-page, var(--paper))" />
        </>
      )}
      {kind === "plus" && <path d="M8 3.2v9.6M3.2 8h9.6" />}
      {kind === "trash" && (
        <>
          <path d="M3 4.5h10M6 4.5V3h4v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" />
        </>
      )}
      {kind === "eyeOff" && (
        <>
          <path d="M2.5 8s2-4 5.5-4 5.5 4 5.5 4-2 4-5.5 4-5.5-4-5.5-4Z" />
          <line x1="2.5" y1="13.5" x2="13.5" y2="2.5" />
        </>
      )}
      {kind === "sortAsc" && (
        <>
          <path d="M4.5 3v10M2.5 11l2 2 2-2M9 4.5h4.5M9 8h3.2M9 11.5h2" />
        </>
      )}
      {kind === "sortDesc" && (
        <>
          <path d="M4.5 13V3M2.5 5l2-2 2 2M9 4.5h4.5M9 8h3.2M9 11.5h2" />
        </>
      )}
      {kind === "freeze" && (
        <>
          <rect x="2.2" y="2.2" width="11.6" height="11.6" rx="1" />
          <line x1="2.2" y1="6.2" x2="13.8" y2="6.2" />
          <line x1="6.2" y1="2.2" x2="6.2" y2="13.8" />
        </>
      )}
      {kind === "more" && (
        <>
          <circle cx="3.5" cy="8" r="1" fill="currentColor" stroke="none" />
          <circle cx="8" cy="8" r="1" fill="currentColor" stroke="none" />
          <circle cx="12.5" cy="8" r="1" fill="currentColor" stroke="none" />
        </>
      )}
    </svg>
  );
}
