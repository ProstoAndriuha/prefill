/**
 * Small pixel glyphs for the seven apps. They label cards, empty states and attachments;
 * switching between apps now lives in the persistent <AppRail/> sidebar.
 */
const APPS = ["notes", "journal", "tasks", "drive", "docs", "sheets", "books"] as const;
type AppId = (typeof APPS)[number];

export function AppGlyph({ id, size = 16 }: { id: AppId; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" shapeRendering="crispEdges" fill="none" stroke="currentColor" strokeWidth="2" className="flex-none">
      {id === "drive" && <path d="M2 7V3h5l2 2h5v8H2V7h12" />}
      {id === "docs" && <path d="M3 2h7l3 3v9H3zM6 7h4M6 10h4" />}
      {id === "books" && <path d="M8 4Q5 2 1 3v10q4-1 7 1 3-2 7-1V3q-4-1-7 1v10" />}
      {id === "sheets" && <path d="M2 2h12v12H2zM2 6h12M2 10h12M7 6v8" />}
      {id === "notes" && (
        <>
          <rect x="3" y="2" width="10" height="12" />
          <path d="M5.5 5.5h5M5.5 8h5M5.5 10.5h3" />
        </>
      )}
      {id === "journal" && (
        <>
          <rect x="2.5" y="2" width="11" height="12" />
          <path d="M5.5 2v12M7.5 5h4M7.5 8h4" />
        </>
      )}
      {id === "tasks" && (
        <>
          <rect x="2.5" y="2.5" width="11" height="11" />
          <path d="M4.75 8l2.25 2.25L10.75 5.75" />
        </>
      )}
    </svg>
  );
}
