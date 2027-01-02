import { type XmlElement, named, descendants, attr } from "./document-import.xml.ts";
import { type PageSetup } from "./document-import.primitives.ts";

export function parsePageSetup(body: XmlElement): PageSetup | undefined {
  const sectPr = named(body, "sectPr") ?? descendants(body, "sectPr").at(-1);
  if (!sectPr) return undefined;
  const pgSz = named(sectPr, "pgSz");
  const pgMar = named(sectPr, "pgMar");
  if (!pgSz && !pgMar) return undefined;

  const w = Number(attr(pgSz, "w") ?? 12240);
  const h = Number(attr(pgSz, "h") ?? 15840);
  const orientAttr = attr(pgSz, "orient")?.toLowerCase();
  const orientation: "portrait" | "landscape" =
    orientAttr === "landscape" || (Number.isFinite(w) && Number.isFinite(h) && w > h) ? "landscape" : "portrait";

  const min = Math.min(w, h);
  const max = Math.max(w, h);
  let paper: "letter" | "a4" | "legal" = "letter";
  if (Math.abs(min - 11906) <= 350 && Math.abs(max - 16838) <= 350) paper = "a4";
  else if (max >= 18500) paper = "legal";

  const inches = (raw?: string) => {
    const n = Number(raw);
    if (!raw || !Number.isFinite(n) || n < 0) return 1;
    return Math.min(4, Math.round((n / 1440) * 100) / 100);
  };
  return {
    paper,
    orientation,
    marginTop: inches(attr(pgMar, "top")),
    marginRight: inches(attr(pgMar, "right")),
    marginBottom: inches(attr(pgMar, "bottom")),
    marginLeft: inches(attr(pgMar, "left")),
  };
}

// --- OOXML VML width parsing ---
export function parseVmlWidthPx(style?: string): number | undefined {
  if (!style) return undefined;
  const m = /(?:^|;)\s*width\s*:\s*([\d.]+)\s*(pt|in|cm|mm|px)/i.exec(style);
  if (!m) return undefined;
  const val = Number(m[1]);
  if (!Number.isFinite(val) || val <= 0) return undefined;
  const unit = m[2].toLowerCase();
  const px = unit === "pt"
    ? val * (96 / 72)
    : unit === "in"
      ? val * 96
      : unit === "cm"
        ? val * (96 / 2.54)
        : unit === "mm"
          ? val * (96 / 25.4)
          : val;
  return Math.max(24, Math.min(720, Math.round(px)));
}
