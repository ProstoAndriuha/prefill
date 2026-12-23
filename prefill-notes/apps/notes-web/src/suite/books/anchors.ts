import type { Mark, Segment } from "./model";
// Preserve original spine and DOM steps even when the reading surface reflows.
const steps = new WeakMap<Node, string>();
export function rememberStep(node: Node, prefix: string) {
  steps.set(node, prefix);
}
export function pointCfi(root: Node, offset: number) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const length = n.textContent?.length || 0;
    if (offset <= length) {
      const step = steps.get(n);
      return step ? "epubcfi(" + step + ":" + offset + ")" : undefined;
    }
    offset -= length;
  }
}
export function reattach(marks: Mark[], texts: string[]) {
  return marks.map((mark) => {
    if (mark.deleted || mark.kind === "Book note") return mark;
    const found: Segment[] = [];
    for (const segment of mark.segments || []) {
      const hits: Segment[] = [];
      for (const [page, text] of texts.entries()) {
        let start = text.indexOf(segment.quote);
        while (start !== -1 && segment.quote) {
          const end = start + segment.quote.length;
          hits.push({
            page,
            start,
            end,
            quote: segment.quote,
            before: text.slice(Math.max(0, start - 30), start),
            after: text.slice(end, end + 30),
          });
          if (hits.length > 100) break;
          start = text.indexOf(segment.quote, start + 1);
        }
        if (hits.length > 100) break;
      }
      const candidates = hits.length <= 1 ? hits : hits.filter((h) => segment.before === h.before && segment.after === h.after);
      if (candidates.length === 1 && hits.length <= 100) found.push(candidates[0]);
    }
    const resolved = found.length > 0 && found.length === mark.segments?.length;
    return { ...mark, ...(resolved ? { segments: found, page: found[0].page } : {}), review: !resolved, updated: Date.now() };
  });
}
