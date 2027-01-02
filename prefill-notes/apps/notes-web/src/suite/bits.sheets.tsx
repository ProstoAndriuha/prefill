import { useEffect, useState } from "react";
import { type Data } from "./storage";
import { FileGlyph } from "./bits.glyphs.tsx";

export type SheetPreviewData = { rows: string[][]; totalRows: number; totalCols: number; sheets: string[] };

/** Load the top-left corner of a spreadsheet for thumbnails, cards and embeds. */
export function useSheetPreview(data: Data | undefined, version = 0, maxRows = 6, maxCols = 7): SheetPreviewData | null {
  const [preview, setPreview] = useState<SheetPreviewData | null>(null);
  const ready = !!data && (!!data.ironcalc || !!data.tabs?.length);
  useEffect(() => {
    let live = true;
    if (!ready || !data) return;
    void import("./workbook").then(({ workbookPreview }) =>
      workbookPreview({ ironcalc: data.ironcalc, tabs: data.tabs }, maxRows, maxCols).then(
        (p) => live && setPreview(p),
        () => {},
      ),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, data?.ironcalc, data?.tabs, version, maxRows, maxCols]);
  return preview;
}

export function MiniSheet({ rows, maxCols = 5, maxRows = 5, className = "" }: { rows: string[][]; maxCols?: number; maxRows?: number; className?: string }) {
  const head = rows[0] ?? [];
  const body = rows.slice(1, 1 + maxRows);
  if (!head.some((c) => c !== "")) return <span className="mini-sheet-empty">Empty sheet</span>;
  return (
    <table className={`mini-sheet ${className}`} aria-hidden>
      <thead>
        <tr>
          {head.slice(0, maxCols).map((c, i) => (
            <th key={i}>{c}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {body.map((r, i) => (
          <tr key={i}>
            {Array.from({ length: Math.min(maxCols, Math.max(1, head.length)) }, (_, j) => (
              <td key={j}>{r[j] ?? ""}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function SheetThumb({ data, version, className = "" }: { data: Data; version?: number; className?: string }) {
  const preview = useSheetPreview(data, version, 5, 5);
  if (!preview) return <FileGlyph kind="sheets" size={24} tile />;
  return <MiniSheet rows={preview.rows} maxCols={4} maxRows={4} className={className} />;
}
