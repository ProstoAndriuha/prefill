import { AppMenuButton } from "../AppRail";
import { Fragment, useState, type ReactNode } from "react";
import { Icon, type IconName } from "../icons";
import { dayToDate, firstLine, localDay, onThisDay } from "../journal/look";
import type { Journals } from "../journal/store";
import type { Entry, Journal, Page } from "../journal/types";
import { IconBtn, Logo } from "../ui";
import { modKey } from "../platform";
import { moodOf, PhotoThumb, photoPrints } from "./MoodBits";

/** A journal with more days than this lists the newest; the rest are a click away in the calendar. */
const RECENT = 30;


export const journalTitle = (j: Journal) => `${j.name || "Untitled"}${j.volume > 1 ? ` ${j.volume}` : ""}`;

/** "Sat 12 Dec", with the year once it isn't this one. */
export function shortDay(day: string, today = new Date()): string {
  const d = dayToDate(day);
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", ...(d.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }) }).replace(",", "");
}

export type Place = "today" | "calendar" | "memories" | "settings" | "page";

/**
 * The tree on the left: the places, then each journal with its written days under it, the way
 * Notes shows folders and pages. Full journals sit under Shelf.
 */
export function Sidebar({
  store,
  today,
  place,
  activeJournal,
  activeDay,
  onToday,
  onCalendar,
  onMemories,
  onSearch,
  onTrash,
  onBrowse,
  onSettings,
  onNew,
  onOpenJournal,
  onOpenDay,
  onDetails,
  onCollapse,
}: {
  store: Journals;
  today: Date;
  place: Place;
  activeJournal?: string;
  activeDay?: string;
  onToday: () => void;
  onCalendar: () => void;
  onMemories: () => void;
  onSearch: (filter?: string) => void;
  onTrash: () => void;
  onBrowse: (id: string) => void;
  onSettings: () => void;
  onNew: () => void;
  onOpenJournal: (j: Entry<Journal>) => void;
  onOpenDay: (journal: string, day: string) => void;
  onDetails: (journal: string) => void;
  onCollapse: () => void;
}) {
  /** Journals the person opened or closed by hand; otherwise the one being read is open. */
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const [shelfOpen, setShelfOpen] = useState(false);
  const onDesk = store.journals.filter((j) => !j.data.shelved);
  const shelf = store.journals.filter((j) => j.data.shelved);
  const memories = store.settings.onThisDay ? onThisDay(store.pages, today).slice(0, 3) : [];

  const journal = (j: Entry<Journal>) => {
    const open = toggled[j.id] ?? j.id === activeJournal;
    const byDay = new Map<string, Entry<Page>>();
    for (const p of store.pages) if (p.data.journal === j.id && !byDay.has(p.data.day)) byDay.set(p.data.day, p);
    const days = [...byDay.keys()].sort().reverse();
    const name = journalTitle(j.data);
    const custom = store.settings.customMoods ?? [];
    // Group the written days under their month so a long list of dates reads like a contents page.
    const months: { key: string; label: string; days: string[] }[] = [];
    for (const day of days.slice(0, RECENT)) {
      const key = day.slice(0, 7);
      const last = months[months.length - 1];
      if (last?.key === key) last.days.push(day);
      else months.push({ key, label: dayToDate(day).toLocaleDateString("en-GB", { month: "long", year: "numeric" }), days: [day] });
    }
    const rowDay = (day: string) => {
      const p = byDay.get(day)!;
      const mood = moodOf(p.data.mood, custom);
      const photos = photoPrints(p.data.prints, store.files);
      return (
        <Row
          key={day}
          active={place === "page" && j.id === activeJournal && day === activeDay}
          onClick={() => onOpenDay(j.id, day)}
          lead={
            photos[0] ? (
              <PhotoThumb id={photos[0].file} rec={store.files.get(photos[0].file)?.data} size={16} />
            ) : mood ? (
              <span aria-hidden className="side-mood-dot" title={`Mood: ${mood.label}`} style={{ background: mood.color }} />
            ) : undefined
          }
        >
          <span className="shrink-0">{day === localDay(today) ? "Today" : shortDay(day, today)}</span>
          <span className="truncate opacity-60">{firstLine(p.data.body, 60)}</span>
        </Row>
      );
    };
    return (
      <li key={j.id}>
        <div className="group flex h-8 items-center pr-1 hover:bg-hair/50 pointer-coarse:h-10">
          <button
            type="button"
            aria-expanded={open}
            aria-label={`${open ? "Hide" : "Show"} the days in ${name}`}
            onClick={() => setToggled((t) => ({ ...t, [j.id]: !open }))}
            className="flex h-full w-8 shrink-0 items-center justify-center text-muted"
          >
            <Icon name={open ? "chevron-down" : "chevron-right"} />
          </button>
          <button
            type="button"
            onClick={() => (setToggled((t) => ({ ...t, [j.id]: true })), onOpenJournal(j))}
            className="flex h-full min-w-0 flex-1 items-center gap-2 text-left text-[13.5px] pointer-coarse:text-[15px]"
          >
            <span aria-hidden className={`h-3.5 w-2.5 shrink-0 border border-ink cover-${j.data.cover}`} />
            <span className="truncate font-medium">{name}</span>
          </button>
          <span className="flex">
            <IconBtn icon="more" label={`Options for ${name}`} onClick={() => onDetails(j.id)} />
          </span>
        </div>
        {open && (
          <ul className="enter [--enter-y:-4px]">
            {months.map((m) => (
              <Fragment key={m.key}>
                <li className="side-month" aria-hidden="true">{m.label}</li>
                {m.days.map((day) => rowDay(day))}
              </Fragment>
            ))}
            {days.length === 0 && <li className="flex h-8 items-center pl-9 text-[13px] text-muted">No pages yet</li>}
            {days.length > RECENT && (
              <Row active={false} onClick={() => onBrowse(j.id)}>
                <span className="text-muted">{days.length - RECENT} older days</span>
              </Row>
            )}
          </ul>
        )}
      </li>
    );
  };

  return (
    <aside className="flex min-h-0 flex-1 flex-col bg-side">
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-hair pr-2 pl-4">
        <span className="flex min-w-0 items-center gap-2">
          <Logo />
          <AppMenuButton />
        </span>
        <span className="flex shrink-0">
          <span className="contents max-md:hidden">
            <IconBtn icon="sidebar" label="Hide the sidebar (Alt B)" onClick={onCollapse} />
          </span>
        </span>
      </div>
      <nav aria-label="Journals" className="min-h-0 flex-1 overflow-y-auto px-1 py-1.5">
        <Nav icon="file" label="Today" hint="T" active={place === "today"} onClick={onToday} />
        <Nav icon="grid" label="Calendar" active={place === "calendar"} onClick={onCalendar} />
        <div className="max-md:hidden">
          <Nav icon="pin" label="Memories" active={place === "memories"} onClick={onMemories} />
        </div>
        <Nav icon="search" label="Search" hint={`${modKey} K`} onClick={() => onSearch()} />

        <div className="mt-2 grid grid-cols-2 gap-x-1 px-1 text-[13px]">
          {([
            ["Recent", "archive"],
            ["Starred", "pin"],
            ["Photos", "image"],
            ["Trash", "trash"],
          ] as const).map(([label, icon]) => (
            <button
              key={label}
              type="button"
              className="flex min-h-8 items-center gap-2 px-2 text-left hover:bg-hair/50 pointer-coarse:min-h-10"
              onClick={() => (label === "Trash" ? onTrash() : onSearch(label))}
            >
              <Icon name={icon} />
              {label}
            </button>
          ))}
        </div>
        <div className="mt-4 flex items-center justify-between pl-2.5 pr-1 text-xs text-muted">
          Journals
          <button className="action" onClick={onNew}>
            + New journal
          </button>
        </div>
        <ul>{onDesk.map(journal)}</ul>

        {shelf.length > 0 && (
          <>
            <button
              type="button"
              aria-expanded={shelfOpen}
              onClick={() => setShelfOpen((v) => !v)}
              className="mt-4 flex h-8 w-full items-center gap-1.5 pl-1.5 text-left text-[12px] font-medium text-muted hover:text-ink"
            >
              <Icon name={shelfOpen ? "chevron-down" : "chevron-right"} />
              Shelf
            </button>
            {shelfOpen && <ul>{shelf.map(journal)}</ul>}
          </>
        )}

        {memories.length > 0 && (
          <>
            <Heading>On this day</Heading>
            <ul>
              {memories.map((p) => (
                <Row key={p.id} active={false} onClick={() => onOpenDay(p.data.journal, p.data.day)}>
                  <span className="shrink-0">{p.data.day.slice(0, 4)}</span>
                  <span className="truncate opacity-60">{firstLine(p.data.body, 60)}</span>
                </Row>
              ))}
            </ul>
          </>
        )}
      </nav>

      <button
        type="button"
        onClick={onSettings}
        aria-current={place === "settings" ? "page" : undefined}
        className={`flex h-9 shrink-0 items-center gap-2.5 border-t border-hair px-4 text-[13px] ${place === "settings" ? "bg-ink text-paper" : "text-muted hover:bg-hair/60 hover:text-ink"}`}
      >
        <Icon name="settings" />
        Settings
      </button>
    </aside>
  );
}

const Heading = ({ children }: { children: ReactNode }) => <h2 className="mt-4 flex h-8 items-center pl-2.5 text-[12px] font-medium text-muted">{children}</h2>;

function Nav({ icon, label, hint, active = false, onClick }: { icon: IconName; label: string; hint?: string; active?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-current={active ? "page" : undefined}
      onClick={onClick}
      className={`flex h-8 w-full items-center gap-2 px-2.5 text-left text-[13.5px] pointer-coarse:h-10 pointer-coarse:text-[15px] ${active ? "bg-ink text-paper" : "hover:bg-hair/50"}`}
    >
      <Icon name={icon} />
      <span className="flex-1">{label}</span>
      {hint && <span className="font-mono text-[11px] opacity-55 pointer-coarse:hidden">{hint}</span>}
    </button>
  );
}

function Row({ active, onClick, children, lead }: { active: boolean; onClick: () => void; children: ReactNode; lead?: ReactNode }) {
  return (
    <li>
      <button
        type="button"
        aria-current={active ? "page" : undefined}
        onClick={onClick}
        className={`flex h-8 w-full items-center gap-2 pr-2 pl-9 text-left text-[13px] whitespace-nowrap pointer-coarse:h-10 pointer-coarse:text-[15px] ${active ? "bg-ink text-paper" : "hover:bg-hair/50"}`}
      >
        {lead}
        {children}
      </button>
    </li>
  );
}
