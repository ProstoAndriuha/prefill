import { parseXml, descendants, children, named, attr } from "./document-import.xml.ts";
import { cleanFontFamily } from "./document-import.text.ts";

export type ThemeInfo = {
  colors: Map<string, string>; // dk1, lt1, dk2, lt2, accent1..6, hlink, folHlink -> #rrggbb
  majorFont?: string;
  minorFont?: string;
};

const THEME_COLOR_ALIAS: Record<string, string> = {
  dark1: "dk1",
  text1: "dk1",
  light1: "lt1",
  background1: "lt1",
  dark2: "dk2",
  text2: "dk2",
  light2: "lt2",
  background2: "lt2",
  hyperlink: "hlink",
  followedHyperlink: "folHlink",
};

export function parseTheme(source?: string): ThemeInfo {
  const colors = new Map<string, string>();
  let majorFont: string | undefined;
  let minorFont: string | undefined;
  if (!source) return { colors };
  const doc = parseXml(source);
  const clrScheme = descendants(doc, "clrScheme")[0];
  if (clrScheme) {
    for (const entry of children(clrScheme)) {
      const srgb = named(entry, "srgbClr");
      const sys = named(entry, "sysClr");
      const hex = attr(srgb, "val") ?? attr(sys, "lastClr");
      if (hex && /^[\da-f]{6}$/i.test(hex)) colors.set(entry.localName, `#${hex.toLowerCase()}`);
    }
  }
  const major = descendants(doc, "majorFont")[0];
  const minor = descendants(doc, "minorFont")[0];
  majorFont = cleanFontFamily(attr(named(major, "latin"), "typeface"));
  minorFont = cleanFontFamily(attr(named(minor, "latin"), "typeface"));
  return { colors, majorFont, minorFont };
}

function applyTintShade(hex: string, tintHex?: string, shadeHex?: string): string {
  let r = parseInt(hex.slice(1, 3), 16);
  let g = parseInt(hex.slice(3, 5), 16);
  let b = parseInt(hex.slice(5, 7), 16);
  if (tintHex && /^[\da-f]{1,2}$/i.test(tintHex)) {
    const f = parseInt(tintHex, 16) / 255;
    r = Math.round(r + (255 - r) * (1 - f));
    g = Math.round(g + (255 - g) * (1 - f));
    b = Math.round(b + (255 - b) * (1 - f));
  }
  if (shadeHex && /^[\da-f]{1,2}$/i.test(shadeHex)) {
    const f = parseInt(shadeHex, 16) / 255;
    r = Math.round(r * f);
    g = Math.round(g * f);
    b = Math.round(b * f);
  }
  const toHex = (v: number) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export const HIGHLIGHT_MAP: Record<string, string> = {
  yellow: "#ffff00",
  green: "#00ff00",
  cyan: "#00ffff",
  magenta: "#ff00ff",
  blue: "#0000ff",
  red: "#ff0000",
  darkblue: "#000080",
  darkcyan: "#008080",
  darkgreen: "#008000",
  darkmagenta: "#800080",
  darkred: "#800000",
  darkyellow: "#808000",
  darkgray: "#808080",
  lightgray: "#c0c0c0",
  black: "#000000",
  white: "#ffffff",
};

export function resolveThemeColor(
  theme: ThemeInfo,
  directVal?: string,
  themeColor?: string,
  themeTint?: string,
  themeShade?: string,
): string | undefined {
  if (directVal) {
    const lower = directVal.trim().toLowerCase();
    if (lower === "auto" || lower === "none" || lower === "nil" || lower === "clear") {
      // Fall through to themeColor only if present (normally absent with auto).
      if (!themeColor) return undefined;
    } else if (/^[\da-f]{6}$/.test(lower)) {
      return `#${lower}`;
    } else if (/^#[\da-f]{6}$/.test(lower)) {
      return lower;
    }
  }
  if (themeColor) {
    const key = THEME_COLOR_ALIAS[themeColor] ?? themeColor;
    const base = theme.colors.get(key);
    if (base) return applyTintShade(base, themeTint, themeShade);
  }
  return undefined;
}

export function resolveThemeFont(theme: ThemeInfo, themeFont?: string): string | undefined {
  if (!themeFont) return undefined;
  if (/^major/i.test(themeFont)) return theme.majorFont;
  if (/^minor/i.test(themeFont)) return theme.minorFont;
  return undefined;
}
