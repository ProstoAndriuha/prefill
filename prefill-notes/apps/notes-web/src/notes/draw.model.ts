
export type Side = "top" | "right" | "bottom" | "left";

export type BoxStyle = "plain" | "dark" | "dashed";

export type Shape = "rect" | "ellipse" | "diamond";

export type Weight = 1 | 2 | 4;

/** Colours are #rrggbb; absent means the theme's ink (or paper, for a fill). */
export const PALETTE = ["#e03131", "#f08c00", "#2f9e44", "#1971c2", "#6741d9", "#c2255c"] as const;

export const TINTS = ["#ffc9c9", "#ffec99", "#b2f2bb", "#a5d8ff", "#d0bfff", "#fcc2d7"] as const;

export const HEX = /^#[0-9a-fA-F]{6}$/;

/** On every element: a group it belongs to, and whether it is locked in place. */
type Common = { group?: string; locked?: boolean };

/** One end of an arrow: a free point, or glued to a side of another element. */
export type End = { x: number; y: number; to?: string; side?: Side };

export type Box = Common & { t: "box"; id: string; x: number; y: number; w: number; h: number; title: string; sub: string; style: BoxStyle; shape?: Shape; color?: string; fill?: string; weight?: Weight };

export type Sticky = Common & { t: "sticky"; id: string; x: number; y: number; w: number; h: number; text: string };

export type Label = Common & { t: "text"; id: string; x: number; y: number; text: string; size: 1 | 2 | 3; bold: boolean; color?: string };

/** A pen stroke: flat x,y pairs. */
export type Pen = Common & { t: "pen"; id: string; pts: number[]; color?: string; weight?: Weight };

export type Arrow = Common & { t: "arrow"; id: string; a: End; b: End; label: string; dashed: boolean; head: boolean; straight?: boolean; color?: string; weight?: Weight };

/** An image on the board. The pixels live in their own record (`blob`), so the drawing stays small. */
export type Pic = Common & { t: "image"; id: string; x: number; y: number; w: number; h: number; blob: string };

/** A file on the board (a PDF, a video, anything): a card that opens it. The bytes are their own record. */
export type FileCard = Common & { t: "file"; id: string; x: number; y: number; w: number; h: number; blob: string; name: string; mime: string; /** Shown in place (picture, video, sound, PDF) rather than as a one-line card. */ embed?: boolean };

export type El = Box | Sticky | Label | Pen | Arrow | Pic | FileCard;

export type Doc = { v: 1; els: El[] };

export type Rect = { x: number; y: number; w: number; h: number };

export type Pt = { x: number; y: number };

export type View = { x: number; y: number; k: number };

export const GRID = 8;

export const MIN_K = 0.2;

export const MAX_K = 3;

export const TEXT_SIZES = [13, 16, 22] as const;

export const STUB = 24;

export const emptyDoc = (): Doc => ({ v: 1, els: [] });

export const snap = (n: number) => Math.round(n / GRID) * GRID;

export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
