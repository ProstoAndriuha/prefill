/** A draft may be empty while the reader edits; only commit a whole page number. */
export function pdfPageOnCommit(draft: string, numPages: number): number | null {
  if (!draft.trim()) return null;
  const page = Number(draft);
  if (!Number.isInteger(page)) return null;
  return Math.min(numPages, Math.max(1, page));
}
