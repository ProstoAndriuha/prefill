/** What goes inside an encrypted record. The server never sees any of this. */

export const COVERS = ["leather", "cloth", "kraft", "check", "stripe"] as const;
export const SIZES = ["pocket", "a5", "square"] as const;
export const PAPERS = ["lined", "dots", "grid", "blank"] as const;
/** Page budgets. 0 means Endless. */
export const PAGE_COUNTS = [96, 192, 240, 0] as const;

export type Cover = (typeof COVERS)[number];
export type Size = (typeof SIZES)[number];
export type Paper = (typeof PAPERS)[number];
export type PageCount = (typeof PAGE_COUNTS)[number];

export type Journal = {
  type: "journal";
  trashed?: number;
  name: string;
  cover: Cover;
  size: Size;
  paper: Paper;
  /** How many pages it holds; 0 is Endless. */
  pages: PageCount;
  band: boolean;
  ribbon: boolean;
  /** Show a short question on a fresh page. */
  prompts: boolean;
  /** Photos keep their colour instead of the black-and-white default. */
  colour: boolean;
  /** The print style and fixing used last, so the next print starts the same way. */
  printStyle?: PrintStyle;
  stick?: Stick;
  /** 1 for the first book; Volume 2 continues the same journal when the first fills up. */
  volume: number;
  /** The id of Volume 1, shared by every volume of the same journal. Absent on Volume 1 itself. */
  series?: string;
  /** When it filled up and moved to the shelf. */
  shelved?: number;
  created: number;
};

/** One dated page. `day` is the local calendar date it belongs to, as YYYY-MM-DD. */
export type Page = {
  type: "page";
  trashed?: number;
  starred?: boolean;
  removed?: Print[];
  journal: string;
  day: string;
  body: string;
  /** The pen the page is written with. Absent means the fountain pen. */
  pen?: Pen;
  /** Photos, video, sound and files stuck onto the page, at most MAX_PRINTS. */
  prints?: Print[];
  /** Pencil drawing on the page. */
  doodle?: Stroke[];
  /** Optional one-tap mood for the day. */
  mood?: string;
  created: number;
  updated: number;
};

export const PENS = ["fountain", "ballpoint", "typewriter", "pencil", "highlighter"] as const;
export type Pen = (typeof PENS)[number];

export const PRINT_STYLES = ["instant", "4x6", "strip"] as const;
export const STICKS = ["tape", "corners", "clip"] as const;
export type PrintStyle = (typeof PRINT_STYLES)[number];
export type Stick = (typeof STICKS)[number];
/** Up to this many prints on one page, so it stays a page and not an album. */
export const MAX_PRINTS = 4;

/**
 * One thing stuck onto a page. `file` is the id of its FileRec. `x` is the left edge as a share
 * of the page's width (0 to 1); `y` is the top in pixels from the top of the page; `tilt` is degrees.
 * The caption doubles as the picture's alt text.
 */
export type Print = {
  scale?: number;
  file: string;
  style: PrintStyle;
  stick: Stick;
  x: number;
  y: number;
  tilt: number;
  caption?: string;
  /** "flow" (the default): the print sits in the page's text flow and wraps below the writing. "free": it can be dragged anywhere on the page. */
  place?: "flow" | "free";
};

/** Optional moods for the day. Colours are used on the calendar, sidebar and reflection. */
export const MOODS = [
  { id: "bright", label: "Bright", color: "#E9C868" },
  { id: "calm", label: "Calm", color: "#8FB8D8" },
  { id: "grateful", label: "Grateful", color: "#E89570" },
  { id: "focused", label: "Focused", color: "#69BE89" },
  { id: "tired", label: "Tired", color: "#A48BEA" },
  { id: "low", label: "Low", color: "#9aa3ad" },
] as const;
export type CustomMood = { id: string; label: string; color: string };

/**
 * A pencil line drawn on a page: points as [x, y] pairs flattened, x as a share of the page's
 * width and y in pixels from the top, so a drawing keeps its place when the page is wider or narrower.
 */
export type Stroke = { ink?: "blue"|"red"|"green"; w: number; pts: number[] };

/** A file's bytes: inline as base64, or (`ext`) encrypted in object storage under the record's own id. */
export type FileRec = { fromDrive?:string; type: "file"; name: string; mime: string; size: number; data: string; ext?: boolean; created: number };

export const TEXT_SIZES = ["small", "medium", "large"] as const;
export const LOCK_MINUTES = [5, 15, 60, 0] as const;

/**
 * How Journal behaves, the same on every device. The newest copy wins if two devices made one.
 * `pages`, `prompts` and `colour` are what a new journal starts with; each journal can differ.
 */
export type Settings = {
  type: "settings";
  /** What opening a journal shows: today's page, or the page the ribbon was left at. */
  openOn: "today" | "ribbon";
  pages: PageCount;
  prompts: boolean;
  onThisDay: boolean;
  weekStart: "monday" | "sunday";
  pen: Pen;
  textSize: (typeof TEXT_SIZES)[number];
  colour: boolean;
  desk: "dotted" | "plain";
  /** Minutes without use before journals lock and keys leave memory. 0 never. */
  lockAfter: (typeof LOCK_MINUTES)[number];
  /** Blur the open page when the window loses focus. */
  hideOnBlur: boolean;
  /** Moods the person added themselves, shown beside the built-in ones. */
  customMoods?: CustomMood[];
  updated: number;
};

export const DEFAULT_SETTINGS: Settings = {
  type: "settings",
  openOn: "today",
  pages: 192,
  prompts: false,
  onThisDay: true,
  weekStart: "monday",
  pen: "fountain",
  textSize: "medium",
  colour: false,
  desk: "dotted",
  lockAfter: 15,
  hideOnBlur: false,
  updated: 0,
};

export type Content = Journal | Page | FileRec | Settings;

/** A decrypted record plus the version the server last confirmed. */
export type Entry<T extends Content = Content> = { id: string; version: number; data: T };

export const isJournal = (e: Entry): e is Entry<Journal> => e.data.type === "journal";
export const isPage = (e: Entry): e is Entry<Page> => e.data.type === "page";
export const isFile = (e: Entry): e is Entry<FileRec> => e.data.type === "file";
export const isSettings = (e: Entry): e is Entry<Settings> => e.data.type === "settings";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function isContent(value: unknown): value is Content {
  const v = value as Content | null;
  if (!v || typeof v !== "object") return false;
  if (v.type === "journal")
    return (
      typeof v.name === "string" &&
      (COVERS as readonly string[]).includes(v.cover) &&
      (SIZES as readonly string[]).includes(v.size) &&
      (PAPERS as readonly string[]).includes(v.paper) &&
      (PAGE_COUNTS as readonly number[]).includes(v.pages)
    );
  if (v.type === "page")
    return (
      typeof v.journal === "string" &&
      typeof v.day === "string" &&
      DAY.test(v.day) &&
      typeof v.body === "string" &&
      (v.pen === undefined || (PENS as readonly string[]).includes(v.pen)) &&
      (v.prints === undefined || (Array.isArray(v.prints) && v.prints.every(isPrint))) &&
      (v.doodle === undefined || (Array.isArray(v.doodle) && v.doodle.every(isStroke))) &&
      (v.mood === undefined || typeof v.mood === "string")
    );
  // Unknown or missing settings fall back to the defaults when read, so any object will do.
  if (v.type === "settings") return typeof v.updated === "number";
  if (v.type === "file")
    return typeof v.name === "string" && typeof v.mime === "string" && typeof v.size === "number" && typeof v.data === "string";
  return false;
}

const num = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

function isPrint(p: Print): boolean {
  return (
    !!p &&
    typeof p.file === "string" &&
    (PRINT_STYLES as readonly string[]).includes(p.style) &&
    (STICKS as readonly string[]).includes(p.stick) &&
    num(p.x) &&
    num(p.y) &&
    num(p.tilt) &&
    (p.caption === undefined || typeof p.caption === "string") &&
    (p.place === undefined || p.place === "flow" || p.place === "free")
  );
}

const isStroke = (s: Stroke) => !!s && num(s.w) && Array.isArray(s.pts) && s.pts.every(num);
