import { useState } from "react";
import { pdfPageOnCommit } from "../notes/pdf-navigation";

/** Keep the input editable without changing the reader's scroll position. */
export function PdfPageNumber({ current, numPages, go }: { current: number; numPages: number; go: (n: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null) {
      const page = pdfPageOnCommit(draft, numPages);
      if (page !== null && page !== current) go(page);
    }
    setDraft(null);
  };

  return (
    <input
      aria-label="Page"
      type="number"
      min={1}
      max={numPages}
      value={draft ?? String(current)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        } else if (e.key === "Escape") {
          e.preventDefault();
          setDraft(null);
        }
      }}
      className="w-12 border border-hair bg-transparent px-1 py-0.5 text-center"
    />
  );
}
