// ── Color / CSS normalization helpers ──

export function cssColorToHex(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  if (!v || v === "transparent" || v === "inherit" || v === "initial" || v === "currentcolor") return null;
  if (/^#[0-9a-f]{6}$/i.test(v)) return v;
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(v);
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`;
  const rgb = /^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(v);
  if (rgb) {
    if (rgb[4] !== undefined) {
      const a = rgb[4].endsWith("%") ? parseFloat(rgb[4]) / 100 : parseFloat(rgb[4]);
      if (a <= 0.01) return null;
    }
    const hex = (n: string) => Math.max(0, Math.min(255, Math.round(Number(n)))).toString(16).padStart(2, "0");
    return `#${hex(rgb[1])}${hex(rgb[2])}${hex(rgb[3])}`;
  }
  return null;
}

export function normalizeFontSize(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  const pt = /^(\d+(?:\.\d+)?)pt$/.exec(v);
  if (pt) {
    const n = parseFloat(pt[1]);
    return n >= 4 && n <= 144 ? `${Number(n.toFixed(1))}pt` : null;
  }
  const px = /^(\d+(?:\.\d+)?)px$/.exec(v);
  if (px) {
    const n = parseFloat(px[1]) * 0.75;
    const rounded = Math.round(n * 2) / 2;
    return rounded >= 4 && rounded <= 144 ? `${rounded}pt` : null;
  }
  return null;
}

export function normalizeFontFamily(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^["']|["']$/g, "").trim();
  if (!cleaned || cleaned.length > 80 || /[;{}]|url\(|expression\(/i.test(cleaned)) return null;
  // Use first family if comma-separated fallback list was pasted, stripping quotes cleanly.
  const first = cleaned.split(",")[0].trim().replace(/^["']|["']$/g, "").trim();
  if (!first || ["inherit", "initial", "unset"].includes(first.toLowerCase())) return null;
  return first;
}

export function safeStyleValue(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const v = raw.trim();
  if (!v || v.length > 120 || /[;{}<>]|url\(|expression\(/i.test(v)) return null;
  return v;
}

export function safeImageSrc(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const v = raw.trim();
  if (/^(https?:\/\/|blob:)/i.test(v)) return v;
  if (/^data:image\/(?:png|jpeg|jpg|gif|webp|bmp|avif);base64,/i.test(v)) return v;
  return null;
}

export function normalizeLinkUrl(raw: string): { href?: string; error?: string } {
  const v = raw.trim();
  if (!v) return {};
  if (/\s/.test(v)) return { error: "Links cannot contain spaces." };
  if (/^(https?:\/\/|mailto:)/i.test(v)) {
    try {
      if (/^mailto:/i.test(v)) {
        return v.length > 7 && v.includes("@") ? { href: v } : { error: "Enter a valid email address after mailto:." };
      }
      new URL(v);
      return { href: v };
    } catch {
      return { error: "Enter a valid URL (e.g. https://example.com)." };
    }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(v)) {
    return { error: "Only http://, https://, and mailto: links are allowed." };
  }
  // Auto-prepend https:// for bare domains like github.com/user
  if (/^[^\s/]+\.[^\s/]+/i.test(v)) {
    try {
      const candidate = `https://${v}`;
      new URL(candidate);
      return { href: candidate };
    } catch {
      return { error: "Enter a valid web address." };
    }
  }
  return { error: "Enter a valid web address (e.g. https://example.com or github.com/user)." };
}

export function parseLengthPt(raw: string | null | undefined): number {
  if (!raw) return 0;
  const s = raw.trim().toLowerCase();
  const m = /^(-?\d+(?:\.\d+)?)(pt|px|in|cm|mm|em|rem)?$/.exec(s);
  if (!m) return 0;
  const n = parseFloat(m[1]);
  switch (m[2]) {
    case "px": return n * 0.75;
    case "in": return n * 72;
    case "cm": return n * 28.346;
    case "mm": return n * 2.8346;
    case "em":
    case "rem": return n * 11;
    default: return n;
  }
}
