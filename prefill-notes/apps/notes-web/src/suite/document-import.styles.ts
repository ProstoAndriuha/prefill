import { type ThemeInfo } from "./document-import.theme.ts";
import { type RunProps, type ParaProps, type StyleDef, type TableProps } from "./document-import.style-types.ts";
import { parseXml, named, allNamed, attr } from "./document-import.xml.ts";
import { parseRunProps, parseParaProps, parseTableProps, mergeRunProps, mergeParaProps, mergeTableProps } from "./document-import.style-properties.ts";
import { type Mark, type TextTransform } from "./document-import.primitives.ts";
import { addMark, mergeDocTextFormat } from "./document-import.text.ts";

export function parseStyles(source: string | undefined, theme: ThemeInfo) {
  let defaultRPr: RunProps = {};
  let defaultPPr: ParaProps = {};
  let defaultParaStyleId: string | undefined;
  const styles = new Map<string, StyleDef>();
  if (source) {
    const doc = parseXml(source);
    const dd = named(doc, "docDefaults");
    if (dd) {
      defaultRPr = parseRunProps(named(named(dd, "rPrDefault"), "rPr"), theme);
      defaultPPr = parseParaProps(named(named(dd, "pPrDefault"), "pPr"), theme);
    }
    for (const s of allNamed(doc, "style")) {
      const id = attr(s, "styleId");
      if (!id) continue;
      const type = attr(s, "type");
      const isDefault = attr(s, "default") === "1" || attr(s, "default") === "true";
      if (isDefault && type === "paragraph") defaultParaStyleId = id;
      styles.set(id, {
        id,
        type,
        name: attr(named(s, "name"), "val"),
        basedOn: attr(named(s, "basedOn"), "val"),
        isDefault,
        rPr: parseRunProps(named(s, "rPr"), theme),
        pPr: parseParaProps(named(s, "pPr"), theme),
        tblPr: parseTableProps(named(s, "tblPr"), theme),
      });
    }
  }

  const cache = new Map<string, { rPr: RunProps; pPr: ParaProps; tblPr: TableProps; name?: string }>();
  function resolve(id?: string, seen = new Set<string>()): { rPr: RunProps; pPr: ParaProps; tblPr: TableProps; name?: string } {
    if (!id) return { rPr: defaultRPr, pPr: defaultPPr, tblPr: {} };
    if (cache.has(id)) return cache.get(id)!;
    if (seen.has(id) || seen.size > 32) return { rPr: defaultRPr, pPr: defaultPPr, tblPr: {} };
    const def = styles.get(id);
    if (!def) return { rPr: defaultRPr, pPr: defaultPPr, tblPr: {} };
    seen.add(id);
    const parent = def.basedOn
      ? resolve(def.basedOn, seen)
      : { rPr: defaultRPr, pPr: defaultPPr, tblPr: {} };
    const resolved = {
      rPr: mergeRunProps(parent.rPr, def.rPr),
      pPr: mergeParaProps(parent.pPr, def.pPr),
      tblPr: mergeTableProps(parent.tblPr, def.tblPr),
      name: def.name,
    };
    cache.set(id, resolved);
    return resolved;
  }

  return { defaultRPr, defaultPPr, defaultParaStyleId, styles, resolve };
}

export function runPropsToMarks(rp: RunProps, base: Mark[] = []): Mark[] {
  let marks = base;
  if (rp.bold) marks = addMark(marks, "bold");
  else if (rp.bold === false) marks = marks.filter((m) => m.type !== "bold");

  if (rp.italic) marks = addMark(marks, "italic");
  else if (rp.italic === false) marks = marks.filter((m) => m.type !== "italic");

  if (rp.underline) marks = addMark(marks, "underline");
  else if (rp.underline === false) marks = marks.filter((m) => m.type !== "underline");

  if (rp.strike) marks = addMark(marks, "strike");
  else if (rp.strike === false) marks = marks.filter((m) => m.type !== "strike");

  if (rp.vertAlign === "superscript") {
    marks = addMark(marks.filter((m) => m.type !== "subscript"), "superscript");
  } else if (rp.vertAlign === "subscript") {
    marks = addMark(marks.filter((m) => m.type !== "superscript"), "subscript");
  } else if (rp.vertAlign === "baseline") {
    marks = marks.filter((m) => m.type !== "superscript" && m.type !== "subscript");
  }

  const textTransform: TextTransform | undefined = rp.caps
    ? "uppercase"
    : rp.smallCaps
      ? "small-caps"
      : undefined;

  const fmtPatch: {
    fontFamily?: string;
    fontSize?: string;
    color?: string;
    backgroundColor?: string;
    textTransform?: TextTransform;
  } = {};
  if (rp.fontFamily) fmtPatch.fontFamily = rp.fontFamily;
  if (rp.fontSize) fmtPatch.fontSize = rp.fontSize;
  if (rp.color) fmtPatch.color = rp.color;
  if (typeof rp.backgroundColor === "string") fmtPatch.backgroundColor = rp.backgroundColor;
  if (textTransform) fmtPatch.textTransform = textTransform;

  if (Object.keys(fmtPatch).length) marks = mergeDocTextFormat(marks, fmtPatch);
  if (rp.backgroundColor === null) {
    const existing = marks.find((m) => m.type === "docTextFormat")?.attrs as Record<string, string> | undefined;
    if (existing?.backgroundColor) {
      const rest = { ...existing };
      delete rest.backgroundColor;
      marks = marks.filter((m) => m.type !== "docTextFormat");
      if (Object.keys(rest).length) marks.push({ type: "docTextFormat", attrs: rest });
    }
  }
  return marks;
}

// --- OOXML Numbering ---
export function parseNumbering(source?: string): Map<string, Map<number, "bulletList" | "orderedList" | "none">> {
  const result = new Map<string, Map<number, "bulletList" | "orderedList" | "none">>();
  if (!source) return result;
  const doc = parseXml(source);
  const toKind = (fmt?: string): "bulletList" | "orderedList" | "none" => {
    const lower = (fmt ?? "").toLowerCase();
    if (lower === "none") return "none";
    if (lower === "bullet") return "bulletList";
    return "orderedList";
  };
  const abstract = new Map<string, Map<number, "bulletList" | "orderedList" | "none">>();
  for (const a of allNamed(doc, "abstractNum")) {
    const aid = attr(a, "abstractNumId");
    if (!aid) continue;
    const levels = new Map<number, "bulletList" | "orderedList" | "none">();
    for (const lvl of allNamed(a, "lvl")) {
      const ilvl = Number(attr(lvl, "ilvl") ?? 0);
      const fmt = attr(named(lvl, "numFmt"), "val");
      levels.set(ilvl, toKind(fmt));
    }
    abstract.set(aid, levels);
  }
  for (const n of allNamed(doc, "num")) {
    const id = attr(n, "numId");
    const ref = attr(named(n, "abstractNumId"), "val");
    if (!id) continue;
    const levels = new Map(ref ? abstract.get(ref) : undefined);
    for (const ov of allNamed(n, "lvlOverride")) {
      const ilvl = Number(attr(ov, "ilvl") ?? 0);
      const lvl = named(ov, "lvl");
      const fmt = lvl && attr(named(lvl, "numFmt"), "val");
      if (fmt !== undefined) levels.set(ilvl, toKind(fmt));
    }
    result.set(id, levels);
  }
  return result;
}
