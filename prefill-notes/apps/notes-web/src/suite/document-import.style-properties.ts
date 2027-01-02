import { type XmlElement, attr, children, named, allNamed } from "./document-import.xml.ts";
import { type ThemeInfo, resolveThemeColor, resolveThemeFont, HIGHLIGHT_MAP } from "./document-import.theme.ts";
import { type BorderSides, type RunProps, type ParaProps, type TabDef, type TableProps } from "./document-import.style-types.ts";
import { cleanFontFamily, cleanFontSize, normalizePt } from "./document-import.text.ts";

const isOff = (el: XmlElement) => {
  const val = attr(el, "val");
  return val !== undefined && ["0", "false", "none", "off"].includes(val.toLowerCase());
};

function borderToCss(el: XmlElement, theme: ThemeInfo): string | null {
  const val = (attr(el, "val") ?? "").toLowerCase();
  if (!val || val === "none" || val === "nil") return null;
  const szEighths = Number(attr(el, "sz") ?? 4);
  const px = Number.isFinite(szEighths) && szEighths > 0 ? Math.max(1, Math.round(szEighths / 6)) : 1;
  const style = val.includes("double")
    ? "double"
    : val.includes("dotted") || val === "dotdash"
      ? "dotted"
      : val.includes("dash")
        ? "dashed"
        : "solid";
  const color = resolveThemeColor(
    theme,
    attr(el, "color"),
    attr(el, "themeColor"),
    attr(el, "themeTint"),
    attr(el, "themeShade"),
  ) ?? "#000000";
  return `${px}px ${style} ${color}`;
}

export function parseBorders(el: XmlElement | undefined, theme: ThemeInfo): BorderSides | undefined {
  if (!el) return undefined;
  const sides: BorderSides = {};
  let any = false;
  for (const child of children(el)) {
    const raw = child.localName;
    const key = raw === "start" ? "left" : raw === "end" ? "right" : raw;
    if (key === "top" || key === "right" || key === "bottom" || key === "left" || key === "insideH" || key === "insideV") {
      sides[key] = borderToCss(child, theme);
      any = true;
    }
  }
  return any ? sides : undefined;
}

export function parseRunProps(rp: XmlElement | undefined, theme: ThemeInfo): RunProps {
  const out: RunProps = {};
  if (!rp) return out;
  const rStyle = named(rp, "rStyle");
  if (rStyle) out.rStyle = attr(rStyle, "val");

  for (const [tag, key] of [
    ["b", "bold"],
    ["i", "italic"],
    ["u", "underline"],
    ["strike", "strike"],
    ["dstrike", "strike"],
    ["caps", "caps"],
    ["smallCaps", "smallCaps"],
  ] as const) {
    const el = named(rp, tag);
    if (el) out[key] = !isOff(el);
  }

  const va = named(rp, "vertAlign");
  const vaVal = va && attr(va, "val")?.toLowerCase();
  if (vaVal === "superscript" || vaVal === "subscript" || vaVal === "baseline") out.vertAlign = vaVal;

  const fonts = named(rp, "rFonts");
  if (fonts) {
    const family =
      cleanFontFamily(attr(fonts, "ascii")) ??
      cleanFontFamily(attr(fonts, "hAnsi")) ??
      cleanFontFamily(attr(fonts, "cs")) ??
      resolveThemeFont(theme, attr(fonts, "asciiTheme")) ??
      resolveThemeFont(theme, attr(fonts, "hAnsiTheme"));
    if (family) out.fontFamily = family;
  }

  const sz = attr(named(rp, "sz"), "val");
  if (sz && /^\d+(?:\.\d+)?$/.test(sz)) {
    const size = cleanFontSize(`${Number(sz) / 2}pt`);
    if (size) out.fontSize = size;
  }

  const colEl = named(rp, "color");
  if (colEl) {
    const color = resolveThemeColor(
      theme,
      attr(colEl, "val"),
      attr(colEl, "themeColor"),
      attr(colEl, "themeTint"),
      attr(colEl, "themeShade"),
    );
    if (color) out.color = color;
  }

  const hl = named(rp, "highlight");
  if (hl) {
    const hlVal = (attr(hl, "val") ?? "").toLowerCase();
    if (hlVal === "none") out.backgroundColor = null;
    else if (HIGHLIGHT_MAP[hlVal]) out.backgroundColor = HIGHLIGHT_MAP[hlVal];
  }

  const shd = named(rp, "shd");
  if (shd && out.backgroundColor === undefined) {
    const bg = resolveThemeColor(
      theme,
      attr(shd, "fill"),
      attr(shd, "themeFill"),
      attr(shd, "themeFillTint"),
      attr(shd, "themeFillShade"),
    );
    if (bg) out.backgroundColor = bg;
  }
  return out;
}

export function mergeRunProps(base: RunProps, over: RunProps): RunProps {
  const out: RunProps = { ...base };
  for (const [k, v] of Object.entries(over)) {
    if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  }
  return out;
}

export function parseParaProps(pp: XmlElement | undefined, theme: ThemeInfo): ParaProps {
  const out: ParaProps = {};
  if (!pp) return out;
  const pStyle = named(pp, "pStyle");
  if (pStyle) out.pStyle = attr(pStyle, "val");

  const jc = attr(named(pp, "jc"), "val")?.toLowerCase();
  if (jc) {
    const mapped = jc === "both" || jc === "distribute" ? "justify" : jc === "start" ? "left" : jc === "end" ? "right" : jc;
    if (mapped === "left" || mapped === "center" || mapped === "right" || mapped === "justify") out.textAlign = mapped;
  }

  const spacing = named(pp, "spacing");
  if (spacing) {
    const before = attr(spacing, "before");
    if (before && /^-?\d+(?:\.\d+)?$/.test(before)) {
      const pt = Number(before) / 20;
      if (pt >= 0 && pt <= 240) out.spaceBefore = normalizePt(pt);
    }
    const after = attr(spacing, "after");
    if (after && /^-?\d+(?:\.\d+)?$/.test(after)) {
      const pt = Number(after) / 20;
      if (pt >= 0 && pt <= 240) out.spaceAfter = normalizePt(pt);
    }
    const line = attr(spacing, "line");
    const rule = (attr(spacing, "lineRule") ?? "auto").toLowerCase();
    if (line && /^\d+(?:\.\d+)?$/.test(line)) {
      const n = Number(line);
      if (rule === "exact" || rule === "atleast") {
        const pt = n / 20;
        if (pt >= 6 && pt <= 144) out.lineHeight = normalizePt(pt);
      } else {
        const ratio = Math.round((n / 240) * 100) / 100;
        if (ratio >= 0.5 && ratio <= 5) out.lineHeight = String(ratio);
      }
    }
  }

  const ind = named(pp, "ind");
  if (ind) {
    const left = attr(ind, "left") ?? attr(ind, "start");
    if (left && /^-?\d+(?:\.\d+)?$/.test(left)) out.indentLeft = normalizePt(Number(left) / 20);
    const right = attr(ind, "right") ?? attr(ind, "end");
    if (right && /^-?\d+(?:\.\d+)?$/.test(right)) out.indentRight = normalizePt(Number(right) / 20);
    const first = attr(ind, "firstLine");
    const hanging = attr(ind, "hanging");
    if (first && /^-?\d+(?:\.\d+)?$/.test(first)) out.firstLineIndent = normalizePt(Number(first) / 20);
    else if (hanging && /^\d+(?:\.\d+)?$/.test(hanging)) out.firstLineIndent = normalizePt(-Number(hanging) / 20);
  }

  const pBdr = parseBorders(named(pp, "pBdr"), theme);
  if (pBdr) {
    if ("top" in pBdr) out.borderTop = pBdr.top;
    if ("bottom" in pBdr) out.borderBottom = pBdr.bottom;
  }

  const shd = named(pp, "shd");
  if (shd) {
    const fillVal = (attr(shd, "fill") ?? "").toLowerCase();
    if (fillVal === "auto" || fillVal === "none" || fillVal === "clear") {
      if (attr(shd, "themeFill")) {
        const bg = resolveThemeColor(theme, undefined, attr(shd, "themeFill"), attr(shd, "themeFillTint"), attr(shd, "themeFillShade"));
        if (bg) out.backgroundColor = bg;
      } else {
        out.backgroundColor = null;
      }
    } else {
      const bg = resolveThemeColor(theme, attr(shd, "fill"), attr(shd, "themeFill"), attr(shd, "themeFillTint"), attr(shd, "themeFillShade"));
      if (bg) out.backgroundColor = bg;
    }
  }

  const pbb = named(pp, "pageBreakBefore");
  if (pbb) out.pageBreakBefore = !isOff(pbb);

  const numPr = named(pp, "numPr");
  if (numPr) {
    const numId = attr(named(numPr, "numId"), "val");
    if (numId !== undefined) out.numId = numId;
    const ilvl = attr(named(numPr, "ilvl"), "val");
    if (ilvl !== undefined && /^\d+$/.test(ilvl)) out.ilvl = Number(ilvl);
  }

  const tabsEl = named(pp, "tabs");
  if (tabsEl) {
    const tabs: TabDef[] = [];
    for (const t of allNamed(tabsEl, "tab")) {
      const val = (attr(t, "val") ?? "").toLowerCase();
      const pos = Number(attr(t, "pos") ?? NaN);
      if (!val || !Number.isFinite(pos)) continue;
      if (val === "clear") tabs.push({ pos, val, clear: true });
      else tabs.push({ pos, val });
    }
    if (tabs.length) out.tabs = tabs;
  }

  const outline = attr(named(pp, "outlineLvl"), "val");
  if (outline !== undefined && /^[0-5]$/.test(outline)) out.outlineLvl = Number(outline);
  return out;
}

function mergeTabs(base: TabDef[] | undefined, over: TabDef[] | undefined): TabDef[] | undefined {
  if (!over?.length) return base ? [...base] : undefined;
  const result = base ? [...base] : [];
  for (const t of over) {
    const idx = result.findIndex((existing) => existing.pos === t.pos);
    if (idx >= 0) result.splice(idx, 1);
    if (!t.clear) result.push(t);
  }
  result.sort((a, b) => a.pos - b.pos);
  return result.length ? result : undefined;
}

export function mergeParaProps(base: ParaProps, over: ParaProps): ParaProps {
  const out: ParaProps = { ...base };
  for (const [k, v] of Object.entries(over)) {
    if (k === "tabs" || v === undefined) continue;
    (out as Record<string, unknown>)[k] = v;
  }
  const tabs = mergeTabs(base.tabs, over.tabs);
  if (tabs) out.tabs = tabs;
  else if (over.tabs?.length) delete out.tabs;
  return out;
}

export function parseTableProps(tblPr: XmlElement | undefined, theme: ThemeInfo): TableProps {
  const out: TableProps = {};
  if (!tblPr) return out;
  const tblStyle = attr(named(tblPr, "tblStyle"), "val");
  if (tblStyle) out.tblStyle = tblStyle;
  const borders = parseBorders(named(tblPr, "tblBorders"), theme);
  if (borders) out.borders = borders;
  return out;
}

export function mergeTableProps(base: TableProps, over: TableProps): TableProps {
  const borders = base.borders || over.borders ? { ...base.borders, ...over.borders } : undefined;
  return {
    tblStyle: over.tblStyle ?? base.tblStyle,
    ...(borders ? { borders } : {}),
  };
}
