import { ChevronDown } from "../../../../../prefill-web/src/shared/ChevronDown";
import { AppMenuButton } from "../AppRail";
import {DrivePicker} from "../DrivePicker";
import { hasPageContent } from "../journal/copies";
import { Glyph } from "./Glyph";
import { Dialog } from "./Dialog";
import { destinationError } from "../journal/entries";
import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type TouchEvent } from "react";
import { caretAfter, createHistory, type Change } from "../journal/history";
import type { AddProblem } from "../journal/store";
import { clock, currentRun, dayToDate, localDay, pageDate, pageDays, PEN_LABEL, promptFor } from "../journal/look";
import type { Journals } from "../journal/store";
import { MAX_PRINTS, MOODS, PENS, type CustomMood, type Entry, type Page, type Pen, type Stroke } from "../journal/types";
import { IconBtn, Logo } from "../ui";

import { DoodleLayer, type DrawTool } from "./Doodle";
import { PrintLayer } from "./Prints";
import { journalTitle, shortDay } from "./Sidebar";
import { burstOn } from "../celebrate";

const RIBBON = "prefill-journal-ribbon";

/** The page a journal was last left open at on this device, for "Open on: Ribbon page". */
export function ribbonDay(journal: string): string | undefined {
  try {
    return (JSON.parse(localStorage.getItem(RIBBON) ?? "{}") as Record<string, string>)[journal];
  } catch {
    return undefined;
  }
}

function keepRibbon(journal: string, day: string) {
  try {
    const all = JSON.parse(localStorage.getItem(RIBBON) ?? "{}") as Record<string, string>;
    localStorage.setItem(RIBBON, JSON.stringify({ ...all, [journal]: day }));
  } catch {
    /* storage blocked: the ribbon just isn't remembered */
  }
}

/**
 * One day's page in one column. Arrow keys turn pages, 1 to 5 pick a pen, D doodles, E erases,
 * P adds a photo or file, Esc leaves the text so those keys work. On a phone, swipe left or
 * right to turn the page. A stylus always draws; a finger scrolls.
 */
export function Editor({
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
  // Undo and redo from the Edit menu, or by shaking a phone, arrive as input events instead of keys.
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const on = (e: InputEvent) => {
      if (e.inputType !== "historyUndo" && e.inputType !== "historyRedo") return;
      e.preventDefault();
      rewindNow.current(e.inputType === "historyUndo" ? "undo" : "redo");
    };
    el.addEventListener("beforeinput", on);
    return () => el.removeEventListener("beforeinput", on);
  }, [right, canWrite]);

  const keys = useRef({ go, setPen, index, setDraw, pickFiles, draw, canWrite });
  keys.current = { go, setPen, index, setDraw, pickFiles, draw, canWrite };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[aria-modal="true"]')) return;
      // Cmd or Ctrl Z undoes, with Shift (or Ctrl Y) redoes. Other fields, like a caption, keep their own.
      const key = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && !e.altKey && (key === "z" || key === "y")) {
        const el = e.target as HTMLElement;
        if (el !== area.current && (el.isContentEditable || /^(TEXTAREA|INPUT|SELECT)$/.test(el.tagName))) return;
        e.preventDefault();
        rewindNow.current(key === "y" || e.shiftKey ? "redo" : "undo");
        return;
      }
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = keys.current;
      if (e.key === "Escape") return k.draw ? k.setDraw(null) : (document.activeElement as HTMLElement | null)?.blur();
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || /^(TEXTAREA|INPUT|SELECT)$/.test(e.target.tagName));
      if (typing) return;
      if (e.key === "ArrowLeft") k.go(k.index - 1);
      else if (e.key === "ArrowRight") k.go(k.index + 1);
      else if (/^[1-5]$/.test(e.key)) k.setPen(PENS[Number(e.key) - 1]);
      else if (k.canWrite && (e.key === "d" || e.key === "D")) k.setDraw(k.draw === "doodle" ? null : "doodle");
      else if (k.canWrite && (e.key === "e" || e.key === "E")) k.setDraw(k.draw === "eraser" ? null : "eraser");
      else if (k.canWrite && (e.key === "p" || e.key === "P")) k.pickFiles();
      else return;
      e.preventDefault();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  // Swipes on a touch screen: sideways turns the page.
  const touch = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: TouchEvent) => {
    const t = e.touches[0];
    if (draw || (e.target as Element).closest("[data-print]")) return void (touch.current = null);
    touch.current = e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null;
  };
  const onTouchEnd = (e: TouchEvent) => {
    const start = touch.current;
    touch.current = null;
    if (!start || getSelection()?.toString()) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) > 60 && Math.abs(dy) < 45) keys.current.go(keys.current.index + (dx < 0 ? 1 : -1));
  };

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

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {milestone > 0 && <div role="status" className="journal-milestone-toast"><MilestonePlant />{milestone} days of journaling in a row</div>}
      <div className="journal-mobile-header"><AppMenuButton /><Logo /></div>
      <header className="journal-nav flex min-h-10 shrink-0 flex-wrap items-center gap-1 border-b border-hair pr-2 pl-2 md:flex-nowrap md:pl-3">
        <span className="journal-desktop-menu"><AppMenuButton /></span>
        <span className="contents md:hidden">
          <IconBtn icon="chevron-left" label="Back to the list" onClick={onBack} />
        </span>
        {!sidebarOpen && (
          <span className="contents max-md:hidden">
            <IconBtn icon="sidebar" label="Show the sidebar (Alt B)" onClick={onToggleSidebar} />
          </span>
        )}
        <p className="flex h-8 min-w-0 flex-1 items-center gap-1.5 pl-1 text-[13px] whitespace-nowrap">
          <button type="button" onClick={onDetails} title="Journal details" className="flex h-full min-w-0 items-center truncate text-muted hover:text-ink">
            <span className="truncate">{journalTitle(j)}</span>
          </button>
          <button
            onClick={() => {
              setJump(right ?? today);
              setPanel("Go to date");
            }}
            className="flex h-full shrink-0 items-center font-medium hover:underline"
            aria-label="Go to date"
          >
            {right ? shortDay(right) : "Date"} <ChevronDown size={14} className="ml-1" />
          </button>
        </p>
        <IconBtn icon="chevron-left" label="Previous page" disabled={index <= 0} onClick={() => go(index - 1)} />
        <span
          className="flex h-8 items-center px-1 font-mono text-[12px] whitespace-nowrap text-muted max-lg:hidden"
          aria-label={j.pages ? `Page ${number} of ${j.pages}` : `Page ${number}`}
          title={j.pages ? `Page ${number} of ${j.pages}` : `Page ${number}`}
        >
          {number}
          {of}
        </span>
        <IconBtn icon="chevron-right" label="Next page" disabled={index >= days.length - 1} onClick={() => go(index + 1)} />
        {writable && right !== today && (
          <button className="action journal-today" onClick={onToday}>
            Today
          </button>
        )}
        {rightPages[0] && (
          <button className="h-8 w-8 text-sm" aria-label="Entry options" onClick={() => onEntry(rightPages[0].id)}>
            {page?.starred ? "★ " : ""}•••
          </button>
        )}
        <input
          ref={picker}
          aria-label="Add attachment"
          type="file"
          multiple
          hidden
          accept="image/*,video/*,audio/*,application/pdf,*/*"
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = "";
            void add(files);
          }}
        />
      </header>

      {canWrite && (
        <div className="journal-tools relative z-20 my-3 shrink-0">
          <div className="tool-dock" role="toolbar" aria-label="Journal tools">
            <button
              aria-label="Write"
              title="Write"
              aria-pressed={!draw}
              onClick={() => {
                setDraw(null);
                area.current?.focus();
              }}
            >
              <Glyph name="text" />
              <span className="max-md:hidden">Write</span>
            </button>
            <button aria-label="Draw" title="Draw (D)" aria-pressed={draw === "doodle"} onClick={() => setDraw("doodle")}>
              <Glyph name="pen" />
              <span className="max-md:hidden">Draw</span>
            </button>
            <button aria-label="Erase" title="Erase (E)" aria-pressed={draw === "eraser"} onClick={() => setDraw("eraser")}>
              <Glyph name="eraser" />
            </button>
            <i />
            <button aria-label="Insert" title="Insert" className="insert-tool" onClick={() => setPanel("Insert")}>
              <Glyph name="insert" />
              <span>Insert</span>
            </button>
            <i />
            <button aria-label="Undo" title="Undo" disabled={!history.canUndo(right)} onClick={() => rewind("undo")}>
              <Glyph name="undo" />
            </button>
            <button aria-label="Redo" title="Redo" disabled={!history.canRedo(right)} onClick={() => rewind("redo")}>
              <Glyph name="redo" />
            </button>
            {draw === "doodle" && (
              <>
                <i />
                <label className="flex items-center gap-1 font-mono text-[11px] text-muted">
                  Handwriting
                  <select aria-label="Handwriting" title="Handwriting style" value={pen} onChange={(e) => setPen(e.target.value as Pen)}>
                    {PENS.map((p) => (
                      <option key={p} value={p}>
                        {PEN_LABEL[p]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex items-center gap-1 font-mono text-[11px] text-muted">
                  Pen
                  <select aria-label="Pen width" className="h-8 border border-hair bg-paper px-1 text-[12px]" value={size} onChange={(e) => setSize(Number(e.target.value))}>
                    {[1, 2, 4, 6].map((w) => (
                      <option key={w} value={w}>
                        {w} px
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex items-center gap-1 font-mono text-[11px] text-muted">
                  Ink
                  <select
                    aria-label="Ink colour"
                    className="h-8 border border-hair bg-paper px-1 text-[12px]"
                    value={ink ?? ""}
                    onChange={(e) => setInk((e.target.value || undefined) as Stroke["ink"])}
                  >
                    <option value="">Default</option>
                    <option value="blue">Blue</option>
                    <option value="red">Red</option>
                    <option value="green">Green</option>
                  </select>
                </label>
              </>
            )}
            {!draw && (
              <>
                <i />
                <div className="hidden items-center gap-1 sm:flex" role="group" aria-label="Text size">
                  {(["small", "medium", "large"] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      aria-label={`${t[0].toUpperCase() + t.slice(1)} text`}
                      title={`${t[0].toUpperCase() + t.slice(1)} text`}
                      aria-pressed={store.settings.textSize === t}
                      onClick={() => store.saveSettings({ textSize: t })}
                      className={`!min-w-7 !px-1.5 font-mono !text-[11px] ${t === "small" ? "!text-[10px]" : t === "large" ? "!text-[13px]" : ""}`}
                    >
                      A
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}
      {panel === "Go to date" && (
        <Dialog title={panel} close={() => setPanel(null)}>
          <form
            className="grid gap-3 p-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!jumpError) {
                onDay(jump);
                setPanel(null);
              }
            }}
          >
            <label>
              Date
              <input type="date" required max={today} value={jump} onChange={(e) => setJump(e.target.value)} />
            </label>
            {jumpError && <p role="alert">{jumpError}</p>}
            <button className="action primary" disabled={!!jumpError}>
              Open date
            </button>
          </form>
        </Dialog>
      )}
      {panel === "Insert" && (
        <Dialog title="Insert" close={() => setPanel(null)}>
          <DrivePicker disabled={savingFiles||prints.length>=MAX_PRINTS} pick={f=>{setPanel(null);void add([f])}}/>
          {[
            ["Photo", "image/*"],
            ["Camera", "image/*"],
            ["Video", "video/*"],
            ["Audio", "audio/*"],
            ["File", "*/*"],
          ].map(([label, accept]) => (
            <button
              key={label}
              className="choice"
              disabled={savingFiles || prints.length >= MAX_PRINTS}
              onClick={() => {
                setPanel(null);
                setDraw(null);
                pickFiles(accept, label === "Camera");
              }}
            >
              {label}
            </button>
          ))}
          <button
            className="choice"
            disabled={prints.length >= MAX_PRINTS}
            onClick={() => setPanel("Voice")}
          >
            Voice note · record
          </button>
          <button
            className="choice border-t border-hair"
            onClick={() => {
              if (j.prompts) setPromptOffset((x) => x + 1);
              store.editJournal(id, { prompts: true });
              setPanel(null);
              setDraw(null);
            }}
          >
            Writing prompt
          </button>
          {!!page?.removed?.length && (
            <button className="choice" onClick={() => setPanel("Removed attachments")}>
              Removed attachments ({page.removed.length})
            </button>
          )}
          <p className="p-4 text-xs text-muted">
            {prints.length} of {MAX_PRINTS} attachments used. Prints sit in the page's text flow by default; pick one and choose Free on page to drag it anywhere.
          </p>
        </Dialog>
      )}
      {panel === "Voice" && (
        <Dialog title="Record a voice note" close={() => setPanel(null)}>
          <VoiceRecorder
            onDone={(file) => {
              setPanel(null);
              setDraw(null);
              void add([file]);
            }}
          />
        </Dialog>
      )}
      {panel === "Removed attachments" && (
        <Dialog title={panel} close={() => setPanel(null)}>
          {page?.removed?.map((x) => (
            <div key={x.file} className="space-y-2 p-4">
              <p>{store.files.get(x.file)?.data.name}</p>
              <button
                className="action"
                disabled={prints.length >= MAX_PRINTS}
                onClick={() => {
                  store.restorePrint(rightPages[0].id, x.file);
                  setPanel(null);
                }}
              >
                Restore
              </button>
              <button
                className="action"
                onClick={() => {
                  if (confirm("Remove this link? The file stays in Drive.")) {
                    void store.discardPrint(rightPages[0].id, x.file);
                    setPanel(null);
                  }
                }}
              >
                Remove link
              </button>
              <a href={`/drive/#${x.file}`} target="_blank" rel="noopener" className="action">Manage in Drive</a>
            </div>
          ))}
        </Dialog>
      )}
      {savingFiles && (
        <p role="status" className="text-center text-xs">
          Saving attachments…
        </p>
      )}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        <article
          ref={sheet}
          key={right ?? "none"}
          style={low ? { minHeight: low } : undefined}
          onDragOver={(e) => {
            if (!canWrite || !e.dataTransfer.types.includes("Files")) return;
            e.preventDefault();
            setDropping(true);
          }}
          onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDropping(false)}
          onDrop={onDrop}
          className={`sheet sheet-${j.paper} ${prints.some((p) => (p.place ?? "flow") === "flow") ? "sheet-has-flow" : ""} mx-auto w-full max-w-[760px] flex-1 shrink-0 ${turn ? "enter-fade" : ""} journal-page-turn-${turn ?? "idle"}`}
          aria-label={right ? `Page ${number}, ${pageDate(right)}${right === today ? ", today" : ""}` : "No pages yet"}
        >
          {right ? (
            <>
              <h1 className="flex min-h-12 items-baseline text-[26px] font-semibold tracking-[-0.02em]">{heading}</h1>
              <MoodRow
                mood={page?.mood}
                custom={store.settings.customMoods ?? []}
                editable={canWrite}
                onPick={(mood) => right && store.writePage(id, right, { mood })}
                onAddCustom={(m) => store.saveSettings({ customMoods: [...(store.settings.customMoods ?? []), m] })}
                onRemoveCustom={(m) => store.saveSettings({ customMoods: (store.settings.customMoods ?? []).filter((x) => x.id !== m) })}
              />
              {j.prompts && canWrite && (
                <p className="group text-[13.5px] leading-8 text-muted">
                  {promptFor(right, promptOffset)}{" "}
                  <button className="underline" onClick={() => setPromptOffset((n) => n + 1)}>
                    Another prompt
                  </button>{" "}
                  <button type="button" onClick={() => store.editJournal(id, { prompts: false })} className="underline">
                    Hide prompts
                  </button>
                </p>
              )}
              {canWrite ? (
                <textarea
                  ref={area}
                  key={right}
                  autoFocus={right === today}
                  readOnly={!!draw}
                  aria-label={right === today ? "Today's entry" : `Entry for ${pageDate(right)}`}
                  className={`ink ink-${pen}`}
                  value={page?.body ?? ""}
                  placeholder={page ? "" : "Start writing."}
                  spellCheck
                  onChange={(e) => write({ field: "body", value: e.target.value })}
                  onPaste={onPaste}
                />
              ) : (
                <Body page={rightPages[0]} />
              )}
              {rightPages.slice(1).map((p) => (
                <Also key={p.id} page={p} onEntry={onEntry} />
              ))}
              <DoodleLayer
                key={`d-${right}`}
                strokes={page?.doodle ?? []}
                tool={canWrite ? draw : null}
                editable={canWrite}
                size={size}
                ink={ink}
                penAlways
                onChange={(value: Stroke[]) => write({ field: "doodle", value })}
              />
              <PrintLayer key={`p-${right}`} store={store} journal={id} day={right} prints={prints} colour={j.colour} editable={canWrite && !draw} />
              {dropping && (
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-3 z-30 flex items-center justify-center border-2 border-dashed border-ink bg-paper/70 font-mono text-[13px]"
                >
                  Drop to add it to this page
                </div>
              )}
              {problems.length > 0 && (
                <div role="alert" className="relative z-30 mt-4 border border-ink bg-paper p-3 text-[13px] leading-[1.5]">
                  {problems.map((p, i) => (
                    <p key={i}>
                      <span className="font-medium">{p.name}:</span> {p.why}
                    </p>
                  ))}
                  {!!retry.length && (
                    <button type="button" className="action mr-3" onClick={() => void add(retry)}>
                      Retry
                    </button>
                  )}
                  <button type="button" onClick={() => setProblems([])} className="mt-1 underline">
                    Dismiss
                  </button>
                </div>
              )}
              {full && right === days.at(-1) && <p className="mt-6 text-[13px] text-muted">Last page. The next day starts Volume {j.volume + 1}.</p>}
            </>
          ) : (
            <p className="text-[13.5px] leading-[1.5] text-muted">This journal has no pages yet.</p>
          )}
        </article>
      </div>
    </div>
  );
}

/** One-tap mood for the day, with optional custom moods kept in settings. */
function MoodRow({
  mood,
  custom,
  editable,
  onPick,
  onAddCustom,
  onRemoveCustom,
}: {
  mood?: string;
  custom: CustomMood[];
  editable: boolean;
  onPick: (mood?: string) => void;
  onAddCustom: (m: CustomMood) => void;
  onRemoveCustom: (id: string) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [color, setColor] = useState<string>(MOODS[0].color);
  const all = [...MOODS, ...custom];
  const current = all.find((m) => m.id === mood);
  if (!editable) {
    return current ? (
      <p className="mb-1 flex items-center gap-2 text-[12.5px] text-muted">
        <span className="inline-block size-2.5 border border-ink" style={{ background: current.color }} />
        Felt {current.label.toLowerCase()}
      </p>
    ) : null;
  }
  return (
    <div className="mb-2 flex flex-wrap items-center gap-1.5" role="group" aria-label="Mood for this day">
      {!open && (
        <span className="flex items-center gap-2 md:hidden">
          {current ? (
            <span className="mood-chip" style={{ ["--mood" as string]: current.color }}>
              <span aria-hidden className="inline-block size-2 border border-ink" style={{ background: current.color }} />
              {current.label}
            </span>
          ) : null}
          <button type="button" className="mood-chip border-dashed" aria-expanded={false} onClick={() => setOpen(true)}>
            {current ? "Change mood" : "Add mood"}
          </button>
        </span>
      )}
      <div className={`${open ? "flex" : "hidden md:flex"} w-full flex-wrap items-center gap-1.5 md:w-auto`}>
      <span className="mr-1 hidden font-mono text-[11px] text-muted md:inline">Mood</span>
      {all.map((m) => {
        const on = mood === m.id;
        return (
          <span key={m.id} className="inline-flex">
            <button
              type="button"
              className="mood-chip"
              aria-pressed={on}
              style={{ ["--mood" as string]: m.color }}
              title={`${m.label}${on ? " · tap to clear" : ""}`}
              onClick={() => onPick(on ? undefined : m.id)}
            >
              <span aria-hidden className="inline-block size-2 border border-ink" style={{ background: m.color }} />
              {m.label}
            </button>
            {on && !MOODS.some((x) => x.id === m.id) && (
              <button type="button" aria-label={`Remove custom mood ${m.label}`} title="Remove this custom mood" className="mood-chip !px-1.5" onClick={() => { onRemoveCustom(m.id); onPick(undefined); }}>
                ×
              </button>
            )}
          </span>
        );
      })}
      {adding ? (
        <span className="flex flex-wrap items-center gap-1.5">
          <input
            autoFocus
            aria-label="Custom mood name"
            placeholder="Name…"
            maxLength={18}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            className="h-7 w-24 border border-ink bg-paper px-1.5 text-[12px] outline-none"
            onKeyDown={(e) => {
              if (e.key === "Escape") setAdding(false);
              if (e.key === "Enter" && label.trim()) {
                const m = { id: "m-" + crypto.randomUUID().slice(0, 8), label: label.trim(), color };
                onAddCustom(m);
                onPick(m.id);
                setLabel("");
                setAdding(false);
              }
            }}
          />
          {MOODS.map((m) => (
            <button
              key={m.color}
              type="button"
              aria-label={`Colour ${m.color}`}
              onClick={() => setColor(m.color)}
              className={`size-6 border ${color === m.color ? "border-ink outline-2 -outline-offset-4 outline-ink" : "border-ink/40"}`}
              style={{ background: m.color }}
            />
          ))}
          <button
            type="button"
            className="h-7 border border-ink px-2 text-[12px]"
            disabled={!label.trim()}
            onClick={() => {
              const m = { id: "m-" + crypto.randomUUID().slice(0, 8), label: label.trim(), color };
              onAddCustom(m);
              onPick(m.id);
              setLabel("");
              setAdding(false);
            }}
          >
            Add
          </button>
        </span>
      ) : (
        <button type="button" className="mood-chip border-dashed" title="Add your own mood" onClick={() => setAdding(true)}>
          + Custom
        </button>
      )}
      {open && (
        <button type="button" className="mood-chip border-dashed md:hidden" onClick={() => { setOpen(false); setAdding(false); }}>
          Done
        </button>
      )}
      </div>
    </div>
  );
}

/** A small plant grows as a journaling milestone is reached. */
function MilestonePlant() {
  return (
    <svg className="journal-milestone-plant" width="32" height="36" viewBox="0 0 32 36" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path className="plant-stem" d="M16 32V14" />
      <path className="plant-leaf plant-leaf-left" d="M16 24C6 24 4 18 4 13c7 0 12 3 12 11Z" />
      <path className="plant-leaf plant-leaf-right" d="M16 18c0-8 5-12 12-13 0 7-4 13-12 13Z" />
      <path d="M8 33h16" />
    </svg>
  );
}

/** Draw microphone samples without connecting the microphone to the speakers. */
function RecordingWaveform({ stream }: { stream: MediaStream }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const surface = canvas.current;
    const ctx = surface?.getContext("2d");
    if (!surface || !ctx || typeof AudioContext === "undefined") return;
    let audio: AudioContext | undefined;
    let source: MediaStreamAudioSourceNode | undefined;
    let frame = 0;
    try {
      audio = new AudioContext();
      const analyser = audio.createAnalyser();
      analyser.fftSize = 256;
      source = audio.createMediaStreamSource(stream);
      source.connect(analyser);
      void audio.resume().catch(() => {});
      const samples = new Uint8Array(analyser.fftSize);
      let last = 0;
      const draw = (time: number) => {
        const motion = document.documentElement.dataset.motion;
        const interval = motion === "reduced" ? 250 : motion === "subtle" ? 100 : 33;
        if (time - last >= interval) {
          last = time;
          analyser.getByteTimeDomainData(samples);
          const { width, height } = surface;
          ctx.clearRect(0, 0, width, height);
          ctx.strokeStyle = getComputedStyle(surface).color;
          ctx.lineWidth = 2;
          ctx.beginPath();
          for (let i = 0; i < samples.length; i++) {
            const x = i * width / (samples.length - 1);
            const y = (samples[i] / 255) * height;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
        frame = requestAnimationFrame(draw);
      };
      frame = requestAnimationFrame(draw);
    } catch {
      // Recording remains available if Web Audio is unsupported.
    }
    return () => {
      cancelAnimationFrame(frame);
      source?.disconnect();
      if (audio && audio.state !== "closed") void audio.close().catch(() => {});
    };
  }, [stream]);
  return <canvas ref={canvas} width={240} height={44} className="journal-recording-wave" aria-label="Live microphone waveform" role="img" />;
}

/** Record a private audio entry; the clip becomes an encrypted attachment on the page. */
function VoiceRecorder({ onDone }: { onDone: (file: File) => void }) {
  const [recording, setRecording] = useState(false);
  const [starting, setStarting] = useState(false);
  const mounted = useRef(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const chunks = useRef<Blob[]>([]);
  const stop = () => stream.current?.getTracks().forEach((t) => t.stop());

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      try {
        if (recorder.current) {
          recorder.current.onstop = null;
          recorder.current.ondataavailable = null;
          if (recorder.current.state !== "inactive") recorder.current.stop();
        }
      } catch {
        /* already stopped */
      }
      stop();
    };
  }, []);

  useEffect(() => {
    if (!recording) return;
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [recording]);

  async function begin() {
    setError("");
    setSeconds(0);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("This browser can't record audio. You can still add an audio file with Insert → Audio.");
      return;
    }
    setStarting(true);
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mounted.current) {
        s.getTracks().forEach(t => t.stop());
        return;
      }
      stream.current = s;
      const mr = new MediaRecorder(s);
      recorder.current = mr;
      chunks.current = [];
      mr.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
      mr.onstop = () => {
        stop();
        const type = mr.mimeType || "audio/webm";
        const blob = new Blob(chunks.current, { type });
        if (!blob.size) return setError("Nothing was recorded. Try again.");
        const stamp = new Date();
        const name = `Voice note ${stamp.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} ${stamp.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}.${type.includes("mp4") ? "m4a" : "webm"}`;
        onDone(new File([blob], name, { type }));
      };
      mr.start();
      setRecording(true);
    } catch {
      stop();
      if (mounted.current) setError("Microphone access was blocked. Allow it in your browser, or add an audio file instead.");
    } finally {
      if (mounted.current) setStarting(false);
    }
  }
  function finish() {
    try {
      recorder.current?.stop();
    } catch {
      /* nothing to stop */
    }
    setRecording(false);
  }
  const mmss = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  return (
    <div className="space-y-4 p-4">
      <p className="text-[13.5px] leading-[1.55] text-muted">
        Recorded here in your browser and encrypted like every other attachment. Nothing is uploaded before it is locked.
      </p>
      {error && <p role="alert" className="border-l-2 border-ink pl-2 text-[13px]">{error}</p>}
      {recording && stream.current && <RecordingWaveform stream={stream.current} />}
      <div className="flex items-center gap-3">
        <span className={`inline-block size-3 border border-ink ${recording ? "journal-recording bg-[var(--brand)]" : ""}`} aria-hidden />
        <span className="font-mono text-[18px]">{mmss}</span>
        {recording ? (
          <button type="button" className="action primary ml-auto h-10 px-4" onClick={finish}>
            Stop &amp; attach
          </button>
        ) : (
          <button type="button" className="action primary ml-auto h-10 px-4" disabled={starting} onClick={() => void begin()}>
            ● Record
          </button>
        )}
      </div>
    </div>
  );
}

function Body({ page }: { page?: Entry<Page> }) {
  if (page && !page.data.body.trim() && (page.data.prints?.length || page.data.doodle?.length)) return null;
  if (!page || !page.data.body.trim()) return <p className="text-[13.5px] leading-8 text-muted">Nothing written this day.</p>;
  return <p className={`ink ink-${page.data.pen ?? "fountain"} break-words whitespace-pre-wrap`}>{page.data.body}</p>;
}

function Also({ page, onEntry }: { page: Entry<Page>; onEntry: (id: string) => void }) {
  if (!hasPageContent(page.data)) return null;
  return (
    <div className="mt-8 border-t border-dashed border-ink pt-2">
      <p className="font-mono text-[11px] leading-6 text-muted">Additional copy saved at {clock(page.data.updated)}</p>
      {page.data.body.trim() && <Body page={page} />}
      <button className="text-sm underline" onClick={() => onEntry(page.id)}>Copy options</button>
    </div>
  );
}
