// Only transfer passive presentation declarations from detached stylesheets.
// Applying them directly to rebuilt nodes keeps selectors out of the app.
const typography = new Set(
  "font-family font-size font-style font-weight font-variant line-height text-indent text-transform text-align text-decoration text-decoration-line letter-spacing word-spacing vertical-align white-space hyphens direction writing-mode text-orientation margin margin-top margin-bottom margin-left margin-right padding padding-top padding-bottom padding-left padding-right border-collapse border-spacing list-style-type break-inside break-before break-after".split(
    " ",
  ),
);
const geometry = new Set(
  "left right top bottom position width height transform transform-origin color background-color".split(" "),
);
export function publicationStyles(src: Document, lookup: (path: string) => string) {
  const rules: { selector: string; style: CSSStyleDeclaration }[] = [];
  for (const node of src.querySelectorAll("style,link[rel=stylesheet]")) {
    const css = node.localName === "style" ? node.textContent : lookup(node.getAttribute("href") || "");
    if (!css || css.length > 500000) continue;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    for (const rule of sheet.cssRules) {
      if (rules.length >= 400) break;
      if (rule instanceof CSSStyleRule && /^[\w\s.#>,*-]{1,140}$/.test(rule.selectorText))
        rules.push({ selector: rule.selectorText, style: rule.style });
    }
  }
  const inline = document.createElement("span");
  return (el: Element, out: HTMLElement, fixed: boolean) => {
    function apply(style: CSSStyleDeclaration) {
      for (const key of Array.from(style)) {
        if (!typography.has(key) && !(fixed && geometry.has(key))) continue;
        const value = style.getPropertyValue(key);
        if (value.length > 180 || /url|var\(|env\(|attr\(|expression|\\/i.test(value)) continue;
        if (key === "position" && !["absolute", "relative", "static"].includes(value)) continue;
        if (key === "font-size" && !fixed && /px$/.test(value))
          out.style.fontSize = Math.max(0.7, Math.min(3, parseFloat(value) / 16)) + "em";
        else out.style.setProperty(key, value);
      }
    }
    for (const rule of rules)
      try {
        if (el.matches(rule.selector)) apply(rule.style);
      } catch {
        /* Unsupported publisher selector. */
      }
    inline.style.cssText = el.getAttribute("style") || "";
    apply(inline.style);
  };
}
