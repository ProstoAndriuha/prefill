import { useEditorKeys } from "./useEditorKeys";
import type { DrawTool } from "./Doodle";
import { hasPageContent } from "../journal/copies";
import { destinationError } from "../journal/entries";
import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { caretAfter, createHistory, type Change } from "../journal/history";
import type { AddProblem } from "../journal/store";
import { currentRun, dayToDate, localDay, pageDays } from "../journal/look";
import type { Journals } from "../journal/store";
import { MAX_PRINTS, type Pen, type Stroke } from "../journal/types";
import { burstOn } from "../celebrate";

export const RIBBON = "prefill-journal-ribbon";

export function ribbonDay(journal: string): string | undefined {
  try {
    return (JSON.parse(localStorage.getItem(RIBBON) ?? "{}") as Record<string, string>)[journal];
  } catch {
    return undefined;
  }
}

export function keepRibbon(journal: string, day: string) {
  try {
    const all = JSON.parse(localStorage.getItem(RIBBON) ?? "{}") as Record<string, string>;
    localStorage.setItem(RIBBON, JSON.stringify({ ...all, [journal]: day }));
  } catch {
    /* storage blocked: the ribbon just isn't remembered */
  }
}

export function useEditorController({
  store,
  id,
  day,
  onDay,
  onBack,
  onDetails,
  onEntry,
  onToday,
  onToggleSidebar,
  sidebarOpen,
}: {
  store: Journals;
  id: string;
  day?: string;
  onDay: (day: string) => void;
  /** Phones only: back to the list. */
  onBack: () => void;
  onDetails: () => void;
  onEntry: (id: string) => void;
  onToday: () => void;
  onToggleSidebar: () => void;
  sidebarOpen: boolean;
}) {
  const entry = store.journals.find((j) => j.id === id);
  const [today, setToday] = useState(() => localDay(new Date()));
  useEffect(() => {
    const t = setInterval(() => setToday(localDay(new Date())), 60_000);
    return () => clearInterval(t);
  }, []);

  const j = entry?.data;
  const writable = !!j && !j.shelved;
  const mine = useMemo(() => store.pages.filter((p) => p.data.journal === id), [store.pages, id]);
  // Today is a page only while the journal has room for it (a full one moves to the shelf instead).
  const full = !!j && j.pages > 0 && new Set(mine.map((p) => p.data.day)).size >= j.pages;
  const todayWritable = writable && (!full || mine.some((p) => p.data.day === today));
  const days = pageDays(
    mine.map((p) => p.data.day),
    today,
    todayWritable,
  );

  // A previously unwritten date is a draft until the first edit.
  if (day && !days.includes(day) && !destinationError(entry, day, today, store.pages)) {
    days.push(day);
    days.sort();
  }
  const [panel, setPanel] = useState<"Insert" | "Go to date" | "Removed attachments" | "Voice" | null>(null);
  const [jump, setJump] = useState(today);
  const [promptOffset, setPromptOffset] = useState(0);
  const [size, setSize] = useState(2);
  const [ink, setInk] = useState<Stroke["ink"]>();
  const [retry, setRetry] = useState<File[]>([]);
  const [savingFiles, setSavingFiles] = useState(false);
  const asked = day ? days.indexOf(day) : -1;
  const index = asked < 0 ? days.length - 1 : asked;
  const [turn, setTurn] = useState<"next" | "back" | null>(null);
  useEffect(() => {
    if (!turn) return;
    const timer = setTimeout(() => setTurn(null), 280);
    return () => clearTimeout(timer);
  }, [turn, index]);
  const go = (to: number) => {
    if (to < 0 || to >= days.length || to === index) return;
    setTurn(to > index ? "next" : "back");
    onDay(days[to]);
  };

  const byDay = (day: string | undefined) => (day ? mine.filter((p) => p.data.day === day).sort((a, b) => a.data.created - b.data.created) : []);
  const right = days[index];
  const rightPages = byDay(right);
  useEffect(() => {
    if (right) keepRibbon(id, right);
    if (right && right !== day) onDay(right);
    setDraw(null);
    setProblems([]);
  }, [id, right]);
  const latestPen = [...mine].sort((a, b) => b.data.updated - a.data.updated)[0]?.data.pen ?? store.settings.pen;
  const [draftPen, setDraftPen] = useState<Pen>(latestPen);
  const pen: Pen = rightPages[0]?.data.pen ?? draftPen;
  const canWrite = writable && !!right;
  const [draw, setDraw] = useState<DrawTool | null>(null);
  const setPen = (p: Pen) => {
    setDraw(null);
    setDraftPen(p);
    if (rightPages[0] && canWrite) store.writePage(id, right, { pen: p });
  };

  // ── photos, video, sound and files
  const picker = useRef<HTMLInputElement>(null);
  const sheet = useRef<HTMLElement>(null);
  const [problems, setProblems] = useState<AddProblem[]>([]);
  const [dropping, setDropping] = useState(false);
  const prints = rightPages[0]?.data.prints ?? [];
  const add = async (files: File[]) => {
    if (!canWrite || !files.length) return;
    setProblems([]);
    const width = sheet.current?.clientWidth ?? 600;
    const before = prints.length;
    setSavingFiles(true);
    try {
      const errors = await store.addFiles(id, right, files, width);
      setProblems(errors);
      setRetry(files.filter((f) => errors.some((e) => e.name === f.name)));
      requestAnimationFrame(() => {
        const nodes = sheet.current?.querySelectorAll("[data-print]");
        const fresh = nodes && nodes.length > before ? nodes[nodes.length - 1] : null;
        if (fresh) burstOn(fresh, { count: 20, distance: 66, size: 5 });
      });
    } finally {
      setSavingFiles(false);
    }
  };
  const pickFiles = (accept = "*/*", camera = false) => {
    if (!canWrite) return;
    if (prints.length >= MAX_PRINTS) return setProblems([{ name: "This page", why: `A page holds ${MAX_PRINTS} prints. Take one off to add another.` }]);
    if (picker.current) {
      picker.current.accept = accept;
      if (camera) picker.current.setAttribute("capture", "environment");
      else picker.current.removeAttribute("capture");
      picker.current.multiple = !camera;
      picker.current.click();
    }
  };
  const onDrop = (e: DragEvent) => {
    setDropping(false);
    if (!canWrite || !e.dataTransfer.files.length) return;
    e.preventDefault();
    void add([...e.dataTransfer.files]);
  };
  const onPaste = (e: ClipboardEvent) => {
    const files = [...e.clipboardData.files];
    if (!files.length) return;
    e.preventDefault();
    void add(files);
  };

  const area = useRef<HTMLTextAreaElement>(null);
  const milestones = useRef(new Set<string>());
  const [milestone, setMilestone] = useState(0);
  useEffect(() => {
    if (!milestone) return;
    const timer = setTimeout(() => setMilestone(0), 3500);
    return () => clearTimeout(timer);
  }, [milestone]);

  // ── undo and redo, for the writing and the drawing
  const [history] = useState(createHistory);
  const [, setSteps] = useState(0);
  const current = (field: Change["field"]) => (field === "body" ? (rightPages[0]?.data.body ?? "") : (rightPages[0]?.data.doodle ?? []));
  const change = (next: { field: "body"; value: string } | { field: "doodle"; value: Stroke[] }) =>
    store.writePage(id, right, { [next.field]: next.value, ...(rightPages[0] ? {} : { pen }) });
  const write = (next: { field: "body"; value: string } | { field: "doodle"; value: Stroke[] }) => {
    history.record(right, { field: next.field, before: current(next.field), after: next.value } as Change);
    if (right === today && next.field === "body" && next.value.trim() && !milestones.current.has(right)
      && !store.pages.some(p => p.data.journal === id && p.data.day === right && hasPageContent(p.data))) {
      milestones.current.add(right);
      const run = currentRun([...store.pages.filter(p => p.data.journal === id && hasPageContent(p.data)).map(p => p.data.day), right], dayToDate(today));
      if ([7, 30, 100, 365].includes(run)) {
        setMilestone(run);
        const heading = sheet.current?.querySelector("h1");
        if (heading) burstOn(heading, { count: 18, distance: 48, size: 4 });
      }
    }
    change(next);
  };
  const rewind = (which: "undo" | "redo") => {
    if (!canWrite) return;
    const before = rightPages[0]?.data.body ?? "";
    const next = history[which](right, current);
    setSteps((n) => n + 1);
    if (!next) return;
    change(next);
    if (next.field !== "body") return;
    const at = caretAfter(before, next.value);
    requestAnimationFrame(() => (area.current?.focus(), area.current?.setSelectionRange(at, at)));
  };
  const rewindNow = useRef(rewind);
  rewindNow.current = rewind;
  const { onTouchStart, onTouchEnd } = useEditorKeys({
    area, rewindNow, go, setPen, index, setDraw, pickFiles, draw, canWrite, right,
  });

  if (!entry || !j) return null;

  const number = right ? days.indexOf(right) + 1 : 0;
  const of = j.pages ? ` of ${j.pages}` : "";
  const page = rightPages[0]?.data;
  // A page grows to hold whatever is stuck or drawn low down on it.
  const low = page
    ? Math.max(0, ...(page.prints ?? []).filter((p) => p.place === "free").map((p) => p.y + 360), ...(page.doodle ?? []).flatMap((s) => s.pts.filter((_, i) => i % 2).map((y) => y + 80)))
    : 0;
  const jumpError = mine.some((p) => p.data.day === jump) ? "" : destinationError(entry, jump, today, store.pages);
  const heading = right ? dayToDate(right).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }) : "";

  return {
    __model: true as const,
    onBack,
    onDetails,
    onEntry,
    onToday,
    onToggleSidebar,
    sidebarOpen,
    today,
    j,
    writable,
    days,
    setPanel,
    setJump,
    index,
    go,
    right,
    rightPages,
    picker,
    add,
    milestone,
    number,
    of,
    page,
    store,
    size,
    setSize,
    ink,
    setInk,
    pen,
    canWrite,
    draw,
    setDraw,
    setPen,
    area,
    history,
    rewind,
    id,
    onDay,
    panel,
    jump,
    setPromptOffset,
    savingFiles,
    prints,
    pickFiles,
    jumpError,
    full,
    promptOffset,
    retry,
    turn,
    sheet,
    problems,
    setProblems,
    dropping,
    setDropping,
    onDrop,
    onPaste,
    write,
    onTouchStart,
    onTouchEnd,
    low,
    heading,
  };
}

export type EditorModel = Extract<ReturnType<typeof useEditorController>, { __model: true }>;
