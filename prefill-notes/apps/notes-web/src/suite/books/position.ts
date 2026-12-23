// Character locations survive viewport, typography and column changes.
export function atOffset(node: Element, offset: number) {
  const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  let n: Node | null, last: Node | undefined;
  while ((n = walk.nextNode())) {
    const len = n.textContent?.length || 0;
    if (!len) continue;
    last = n;
    if (offset < len) {
      const range = new Range();
      range.setStart(n, Math.max(0, offset));
      range.setEnd(n, Math.max(0, offset) + 1);
      return range.getBoundingClientRect();
    }
    offset -= len;
  }
  if (last) {
    const range = new Range();
    const len = last.textContent!.length;
    range.setStart(last, len - 1);
    range.setEnd(last, len);
    return range.getBoundingClientRect();
  }
}
export function firstVisible(root: HTMLElement, _rtl: boolean, page?: number) {
  const text = (page == null ? root : root.querySelector('[data-page="' + page + '"]'))?.querySelector(".bk-text");
  if (!text) return 0;
  const box = root.getBoundingClientRect();
  const walk = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
  let n: Node | null,
    offset = 0;
  while ((n = walk.nextNode())) {
    const length = n.textContent?.length || 0;
    if (!length) continue;
    const r = new Range();
    r.selectNodeContents(n);
    const visible = (b: DOMRect) =>
      b.width && b.height && b.bottom > box.top + 2 && b.top < box.bottom && b.right > box.left && b.left < box.right;
    if (Array.from(r.getClientRects()).some(visible)) {
      // Find the first visible character. Check complete ranges so wrapped lines
      // and right-to-left runs remain valid during the search.
      let lo = 0,
        hi = length - 1;
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2);
        r.setStart(n, 0);
        r.setEnd(n, mid + 1);
        if (Array.from(r.getClientRects()).some(visible)) hi = mid;
        else lo = mid + 1;
      }
      return offset + lo;
    }
    offset += length;
  }
  return 0;
}
