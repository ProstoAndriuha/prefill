import { type FileKind } from "../journal/files";
import { type FileRec, type PrintStyle, type Stick } from "../journal/types";


export const STYLE_LABEL: Record<PrintStyle, string> = { instant: "Instant", "4x6": "4×6", strip: "Photo strip" };

export const STICK_LABEL: Record<Stick, string> = { tape: "Tape", corners: "Photo corners", clip: "Clip" };

export /** "11 December", for the alt text of a print with no caption. */
const shortDay = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString([], { day: "numeric", month: "long" });

/** The default reading of a print without a caption. */
export function altText(kind: FileKind | "unknown", day: string, rec?: FileRec): string {
  const when = shortDay(day);
  if (kind === "image" || kind === "unknown") return `Photo, ${when}`;
  if (kind === "video") return `Video, ${when}`;
  if (kind === "audio") return `Sound, ${when}`;
  return `${rec?.name ?? "File"}, ${when}`;
}

export /** The outside size of a print before the page scales it, so it can be kept on the page. */
function frameSize(style: PrintStyle, kind: FileKind | "unknown", aspect: number, captioned: boolean): { w: number; h: number } {
  if (kind === "audio" || kind === "pdf" || kind === "other") return { w: 236, h: 142 + (captioned ? 20 : 0) };
  if (style === "strip" && kind !== "video") return { w: 112, h: 4 * 66 + 3 * 6 + 32 };
  if (style === "4x6") {
    const landscape = aspect >= 1;
    return { w: (landscape ? 300 : 200) + 16, h: (landscape ? 200 : 300) + 16 + (captioned ? 22 : 0) };
  }
  return { w: 220, h: 240 };
}
