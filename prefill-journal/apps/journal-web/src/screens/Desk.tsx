import { AppMenuButton } from "../AppRail";
import { Actions, type Action } from "./Actions";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Me } from "../api";
import { AppRail } from "../AppRail";
import { usePhone } from "../device";
import { formatBytes } from "../format";
import { Icon } from "../icons";
import { localDay, pageDays, usage, wordCount } from "../journal/look";
import { NEW_JOURNAL, useJournals, type SaveState } from "../journal/store";
import type { Entry, Journal } from "../journal/types";
import { setTheme, THEMES, useTheme, type ThemeId } from "../theme";
import { Dither, FormError, IconBtn, Loading, ToolButton } from "../ui";
import { Calendar } from "./Calendar";
import { Editor, ribbonDay } from "./Editor";
import { JournalForm, type JournalPick } from "./JournalForm";
import { Memories } from "./Memories";
import { Search } from "./Search";
import { Settings } from "./Settings";
import { Sidebar, type Place } from "./Sidebar";

type View =
  | { kind: "home" }
  | { kind: "page"; id: string; day?: string }
  | { kind: "calendar"; focus?: string; journal?: string }
  | { kind: "memories" }
  | { kind: "new"; name: string }
  | { kind: "edit"; id: string }
  | { kind: "settings" };

/** Home once signed in and unlocked: the journals on the left, today's page beside them. */
export function Desk({
  me,
  onLogout,
  onLock,
  onOpenSecurity,
  startIn = "desk",
}: {
  me: Me;
  onLogout: () => void;
  onLock: () => void;
  onOpenSecurity: (section?: string, from?: "desk" | "settings") => void;
  startIn?: "desk" | "settings";
}) {
  const store = useJournals();
  useSettingsEffects(store, onLock);
  const phone = usePhone();
  const theme = useTheme();
  const [view, setView] = useState<View>({ kind: startIn === "settings" ? "settings" : "home" });
  /** On a phone one of the two shows at a time; it opens today's page straight away. */
  const [showList, setShowList] = useState(startIn !== "settings");
  const openedOnPhone = useRef(false);
  const [sidebar, setSidebar] = useState(true);
  const [searching, setSearching] = useState(false);
  const [action, setAction] = useState<Action | null>(null);
  const [undo, setUndo] = useState("");
  const [notice, setNotice] = useState("");
  const [filter, setFilter] = useState("Recent");
  const [lastSurprise, setLastSurprise] = useState<{ journal: string; day: string }>();
  const previous = useRef<View>({ kind: "home" });
  const details = (id: string) => {
    previous.current = view;
    show({ kind: "edit", id });
  };
  const browse = (id: string) => show({ kind: "calendar", journal: id });
  const search = (kind = "Recent") => {
    setFilter(kind);
    setSearching(true);
  };
  const trashed = (id: string) => {
    store.moveToTrash(id);
    setUndo(id);
    setNotice("");
  };
  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(""), 8000);
    return () => clearTimeout(t);
  }, [undo]);
  const [today, setToday] = useState(() => new Date());

  // "Today" follows the date if the tab stays open past midnight.
  useEffect(() => {
    const t = setInterval(() => setToday(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);

  const onDesk = store.journals.filter((j) => !j.data.shelved);
  // Today's journal is the one written in most recently, or the first one.
  const latest = [...store.pages].sort((a, b) => b.data.updated - a.data.updated).find((p) => onDesk.some((j) => j.id === p.data.journal));
  const daily = onDesk.find((j) => j.id === latest?.data.journal) ?? onDesk[0];

  // A weekly reflection draft handed over from Tasks lands in today's page when it is still empty.
  useEffect(() => {
    if (store.status !== "ready" || !daily) return;
    try {
      const raw = localStorage.getItem("prefill-journal-draft");
      if (!raw) return;
      const draft = JSON.parse(raw) as { day?: string; body?: string };
      if (!draft.body || draft.day !== localDay(today)) return;
      localStorage.removeItem("prefill-journal-draft");
      const page = store.pages.find((p) => p.data.journal === daily.id && p.data.day === draft.day);
      if (!page || !page.data.body.trim()) store.writePage(daily.id, draft.day!, { body: draft.body });
      else store.addDraftPage(daily.id, draft.day!, draft.body);
    } catch {
      /* ignore a malformed draft */
    }
  }, [store.status, daily?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const show = (next: View) => {
    setSearching(false);
    setShowList(false);
    setView(next);
  };
  const openDay = (id: string, day: string) => show({ kind: "page", id, day });
  /** Open a journal on today's page; a full one moves to the shelf and its next volume opens. */
  const openToday = (id: string) => show({ kind: "page", id: store.openForToday(id, today), day: localDay(today) });
  const openJournal = (j: Entry<Journal>) => {
    const ribbon = ribbonDay(j.id);
    if (store.settings.openOn === "ribbon" && ribbon) return openDay(j.id, ribbon);
    return j.data.shelved ? show({ kind: "page", id: j.id }) : openToday(j.id);
  };
  const newJournal = () => show({ kind: "new", name: "" });
  const goToday = () => (daily ? openToday(daily.id) : newJournal());

  // Open straight onto today's page, on computers and on a phone's first visit.
  useEffect(() => {
    if (store.status !== "ready" || view.kind !== "home" || !daily) return;
    if (phone) {
      if (openedOnPhone.current) return;
      openedOnPhone.current = true;
      setShowList(false);
    }
    setView({ kind: "page", id: store.openForToday(daily.id, today), day: localDay(today) });
  }, [store.status, view.kind, daily?.id, phone]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(()=>{
    if(store.status!=="ready")return
    const linked=store.pages.find(p=>p.id===location.hash.slice(1))
    if(linked)openDay(linked.data.journal,linked.data.day)
  },[store.status])

  // With no journals yet, open on the welcome page (even on a phone, where the list otherwise comes first).
  useEffect(() => {
    if (store.status === "ready" && onDesk.length === 0) setShowList(false);
  }, [store.status, onDesk.length]);

  // Ctrl K (or Cmd K) searches from anywhere, T opens today's page, Alt B hides the sidebar.
  const todayKey = useRef(goToday);
  todayKey.current = goToday;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) return;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearching((v) => !v);
        return;
      }
      if (e.altKey && e.code === "KeyB") {
        e.preventDefault();
        setSidebar((v) => !v);
        return;
      }
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.key.toLowerCase() !== "t") return;
      if (e.target instanceof HTMLElement && (e.target.isContentEditable || /^(TEXTAREA|INPUT|SELECT)$/.test(e.target.tagName))) return;
      e.preventDefault();
      todayKey.current();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  if (store.status === "loading") return <Loading label="Opening your journals" />;
  if (store.status === "error")
    return (
      <main className="grid min-h-dvh place-items-center px-6">
        <div className="flex max-w-sm flex-col gap-4">
          <h1 className="text-[17px] font-semibold">Your journals didn't open</h1>
          <FormError>{store.error}</FormError>
          <ToolButton primary onClick={store.retry} className="self-start">
            Try again
          </ToolButton>
        </div>
      </main>
    );

  const opened = view.kind === "page" ? store.journals.find((j) => j.id === view.id) : undefined;
  const openedDay = view.kind === "page" ? view.day : undefined;
  const editing = view.kind === "edit" ? store.journals.find((j) => j.id === view.id) : undefined;
  const isToday = !!opened && !!daily && opened.id === daily.id && openedDay === localDay(today);
  const place: Place =
    view.kind === "calendar" || view.kind === "memories" || view.kind === "settings"
      ? view.kind
      : isToday ? "today" : "page";
  const home = () => {
    setView({ kind: "home" });
    setShowList(true);
  };

  let main: ReactNode;
  if (view.kind === "new" || editing) {
    const back = () => (editing && previous.current.kind !== "home" ? show(previous.current) : home());
    const { pages, prompts, colour } = store.settings;
    const start: JournalPick = editing ? editing.data : { ...NEW_JOURNAL, pages, prompts, colour, name: view.kind === "new" ? view.name : "" };
    main = (
      <JournalForm
        key={editing?.id ?? "new"}
        start={start}
        editing={!!editing}
        used={editing ? usage(editing.id, store.pages).used : 0}
        onCancel={back}
        onSave={(pick) => {
          if (!editing) return openToday(store.createJournal(pick));
          store.editJournal(editing.id, pick);
          back();
        }}
        onDelete={editing ? () => (trashed(editing.id), home()) : undefined}
      />
    );
  } else if (view.kind === "settings") {
    main = <Settings me={me} store={store} onBack={home} onAccount={(section) => onOpenSecurity(section, "settings")} />;
  } else if (view.kind === "calendar") {
    main = (
      <Calendar key={(view.focus ?? "now") + view.journal} initialJournal={view.journal} store={store} today={today} focus={view.focus} onOpen={openDay} />
    );
  } else if (view.kind === "memories") {
    main = (
      <Memories
        store={store}
        today={today}
        onOpen={openDay}
        lastSurprise={lastSurprise}
        onSurprise={(journal, day) => {
          setLastSurprise({ journal, day });
          openDay(journal, day);
        }}
      />
    );
  } else if (opened) {
    main = (
      <Editor
        key={opened.id}
        store={store}
        id={opened.id}
        day={openedDay}
        onDay={(day) => setView({ kind: "page", id: opened.id, day })}
        onBack={() => setShowList(true)}
        onDetails={() => setAction({ kind: "journal", id: opened.id })}
        onEntry={(id) => setAction({ kind: "entry", id })}
        onToday={() => openToday(opened.id)}
        onToggleSidebar={() => setSidebar(true)}
        sidebarOpen={sidebar}
      />
    );
  } else {
    main = onDesk.length === 0 ? <Empty onDaily={() => show({ kind: "new", name: "Daily" })} onOwn={newJournal} /> : null;
  }

  // The page's own bar has the back and show-sidebar buttons; other screens get them here.
  const bare = view.kind !== "page";
  // Words on the page in view, for the status bar.
  const words =
    view.kind === "page"
      ? store.pages.filter((p) => p.data.journal === view.id && p.data.day === view.day).reduce((n, p) => n + wordCount(p.data.body), 0)
      : null;
  const written = opened
    ? pageDays(
        store.pages.filter((p) => p.data.journal === opened.id).map((p) => p.data.day),
        localDay(today),
        false,
      ).length
    : null;

  return (
    <div className="app-rail-offset enter-fade flex h-dvh flex-col pr-[env(safe-area-inset-right)]">
      <AppRail
        current="journal"
        onSearch={() => search("Recent")}
        onSettings={() => show({ kind: "settings" })}
        onAccount={() => onOpenSecurity()}
        accountInitial={me.user.email[0]}
        accountLabel={me.user.email}
      />
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div
          className={`sidebar-shell flex min-h-0 flex-col overflow-hidden max-md:flex-1 md:shrink-0 md:border-r md:border-hair ${sidebar ? "md:w-[260px]" : "md:w-0 md:border-r-0"} ${showList ? "" : "max-md:hidden"}`}
        >
          <div data-open={sidebar || phone} className="sidebar-slide flex min-h-0 flex-1 flex-col md:w-[260px] md:shrink-0">
            <Sidebar
              store={store}
              today={today}
              place={place}
              activeJournal={opened?.id}
              activeDay={openedDay}
              onToday={goToday}
              onCalendar={() => show({ kind: "calendar" })}
              onMemories={() => show({ kind: "memories" })}
              onSearch={search}
              onTrash={() => setAction({ kind: "trash", id: "" })}
              onBrowse={browse}
              onSettings={() => show({ kind: "settings" })}
              onNew={newJournal}
              onOpenJournal={openJournal}
              onOpenDay={openDay}
              onDetails={(id) => setAction({ kind: "journal", id })}
              onCollapse={() => setSidebar(false)}
            />
          </div>
        </div>
        <main className={`flex min-h-0 min-w-0 flex-1 flex-col ${showList ? "max-md:hidden" : ""}`}>
          {bare && (
            <div className={`flex h-12 shrink-0 items-center border-b border-hair px-2 ${sidebar ? "md:hidden" : ""}`}>
              <span className="contents md:hidden">
                <AppMenuButton />
                <IconBtn icon="chevron-left" label="Back to the list" onClick={() => setShowList(true)} />
                <span className="ml-1 text-[15px] font-semibold tracking-tight">Journal</span>
              </span>
              <span className="contents max-md:hidden">
                <IconBtn icon="sidebar" label="Show the sidebar (Alt B)" onClick={() => setSidebar(true)} />
              </span>
            </div>
          )}
          {view.kind === "page" ? main : view.kind === "settings" ? <div className="flex min-h-0 flex-1 flex-col">{main}</div> : <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">{main}</div>}
        </main>
      </div>

      <StatusBar
        me={me}
        save={store.save}
        words={phone && showList ? null : words}
        days={written}
        theme={theme}
        onPlan={() => onOpenSecurity("plan")}
        onRecovery={() => onOpenSecurity("recovery")}
        onLogout={onLogout}
      />
      {phone && view.kind !== "settings" && view.kind !== "new" && !editing && (showList || view.kind !== "page") && (
        <JournalTabs
          active={showList ? "" : view.kind === "memories" ? "memories" : view.kind === "calendar" ? "calendar" : place === "today" ? "today" : ""}
          onToday={goToday}
          onCalendar={() => show({ kind: "calendar" })}
          onMemories={() => show({ kind: "memories" })}
          onSearch={() => search("Recent")}
        />
      )}

      {action && (
        <Actions
          key={action.id}
          action={action}
          store={store}
          close={() => setAction(null)}
          open={openDay}
          browse={browse}
          details={details}
          home={home}
          today={openToday}
          trashed={trashed}
        />
      )}
      {undo && store.trash.some((item) => item.id === undo) && (
        <div role="status" className="fixed bottom-14 left-1/2 z-40 flex w-max max-w-[90vw] -translate-x-1/2 gap-4 bg-ink px-4 py-3 text-sm text-paper">
          {notice || "Moved to Trash"}
          {!notice && (
            <button
              className="underline"
              onClick={() => {
                const err = store.restore(undo);
                if (err) setNotice(err);
                else setUndo("");
              }}
            >
              Undo
            </button>
          )}
        </div>
      )}
      {searching && (
        <Search
          initial={filter}
          store={store}
          today={today}
          onClose={() => setSearching(false)}
          onOpen={openDay}
          onGoto={(day) => show({ kind: "calendar", focus: day })}
        />
      )}
    </div>
  );
}

const SAVE_LABEL = { saved: "Saved, encrypted", saving: "Saving…", waiting: "Rate-limited, waiting to save…", offline: "Offline, will retry", error: "Not saved" } as const;

function StatusBar({
  me,
  save,
  words,
  days,
  theme,
  onPlan,
  onRecovery,
  onLogout,
}: {
  me: Me;
  save: SaveState;
  words: number | null;
  days: number | null;
  theme: ThemeId;
  onPlan: () => void;
  onRecovery: () => void;
  onLogout: () => void;
}) {
  const { plan } = me;
  const saveText =
    save.kind === "error"
      ? save.message
      : save.kind === "waiting"
        ? `Waiting to save ${save.pending} ${save.pending === 1 ? "item" : "items"}…`
        : SAVE_LABEL[save.kind];
  return (
    <footer data-editor={words !== null} data-save={save.kind} data-recovery={me.user.recovery_key_set} className="flex h-[calc(2rem+env(safe-area-inset-bottom))] shrink-0 items-stretch overflow-hidden border-t border-hair bg-side pb-[env(safe-area-inset-bottom)] font-mono text-[12px] whitespace-nowrap">
      <span role="status" aria-live="polite" title={saveText} className="flex w-10 shrink-0 items-center justify-center bg-ink text-paper">
        <span key={save.kind} className="save-icon-pop flex items-center justify-center">
          {save.kind === "saving" || save.kind === "waiting" ? <Dither className="size-4 [--px:2px]" /> : <Icon name={save.kind === "saved" ? "check" : "alert"} />}
        </span>
      </span>
      <span className={`flex min-w-0 items-center truncate px-2.5 ${save.kind === "saved" ? "text-muted max-sm:hidden" : ""}`}>{saveText}</span>
      {words !== null && (
        <span className="flex items-center gap-4 px-2.5 text-muted">
          <span>
            {words.toLocaleString()} {words === 1 ? "word" : "words"}
          </span>
          {days !== null && days > 0 && (
            <span className="max-sm:hidden">
              {days} {days === 1 ? "day" : "days"} written
            </span>
          )}
        </span>
      )}
      <span className="min-w-0 flex-1" />
      {!me.user.recovery_key_set && (
        <button
          type="button"
          onClick={onRecovery}
          title="If you forget your password, your journals are lost without a recovery key."
          className="flex items-center gap-2 bg-ink px-2.5 text-paper"
        >
          <Icon name="key" />
          <span className="max-sm:sr-only">No recovery key</span>
        </button>
      )}
      <button
        type="button"
        onClick={onPlan}
        title={`${plan.name} plan. Open plan and storage.`}
        className="flex items-center gap-2 px-2.5 text-muted hover:bg-hair/60 hover:text-ink"
      >
        <Icon name="disk" />
        {formatBytes(plan.storage_used_bytes)} of {formatBytes(plan.storage_limit_bytes)}
      </button>
      <select
        aria-label="Theme"
        title="Theme"
        value={theme}
        onChange={(e) => setTheme(e.target.value as ThemeId)}
        className="cursor-pointer border-0 bg-transparent px-1.5 text-muted hover:bg-hair/60 hover:text-ink max-sm:hidden"
      >
        {THEMES.map((t) => (
          <option key={t.id} value={t.id}>
            {`Theme: ${t.label}`}
          </option>
        ))}
      </select>
      <button
        type="button"
        onClick={onLogout}
        title={`Log out ${me.user.email}`}
        aria-label="Log out"
        className="flex w-9 shrink-0 items-center justify-center text-muted hover:bg-hair/60 hover:text-ink"
      >
        <Icon name="logout" />
      </button>
    </footer>
  );
}

function Empty({ onDaily, onOwn }: { onDaily: () => void; onOwn: () => void }) {
  return (
    <section className="journal-welcome relative flex min-h-[520px] w-full flex-1 items-center justify-center overflow-hidden px-6 py-12 text-muted">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-80 [background-image:radial-gradient(var(--color-hair)_1px,transparent_1.2px)] [background-size:16px_16px] [mask-image:radial-gradient(ellipse_at_center,black,transparent_74%)]"
      />
      <div className="relative flex w-full max-w-[560px] flex-col items-center text-center">
        <svg
          viewBox="0 0 34 22"
          aria-hidden="true"
          shapeRendering="crispEdges"
          className="mb-6 h-auto w-[248px] max-w-full text-ink drop-shadow-[5px_5px_0_var(--color-hair)]"
        >
          <g transform="translate(1 1)" fill="var(--color-hair)" opacity=".85">
            <path d="M5 6h11v12H5zM18 6h11v12H18z" />
            <path d="M4 5h26v1H4zM4 18h26v1H4zM4 5h1v14H4zM29 5h1v14h-1zM25 3h2v6h-2zM4 5h26v14H4z" />
          </g>
          <path fill="var(--color-paper)" d="M5 6h11v12H5zM18 6h11v12H18z" />
          <path
            fill="currentColor"
            d="M25 3h2v8h-2zM4 5h26v1H4zM4 18h26v1H4zM4 5h1v14H4zM29 5h1v14h-1zM16 5h2v14h-2zM6 7h8v1H6zM6 9h9v1H6zM6 11h7v1H6zM6 13h8v1H6zM6 15h5v1H6zM19 7h4v1h-4zM19 9h8v1h-8zM19 11h5v1h-5zM19 13h7v1h-7zM19 15h4v1h-4zM2 7h1v3H2zM1 8h3v1H1zM31 10h1v3h-1zM30 11h3v1h-3zM32 4h1v1h-1zM1 15h1v1H1z"
          />
        </svg>
        <p className="mb-2.5 font-mono text-[11px] uppercase tracking-[0.16em] text-muted">Journal · your first pages</p>
        <h2 className="text-[28px] font-semibold leading-[1.1] tracking-[-0.035em] text-ink max-md:text-[24px]">Start with one journal.</h2>
        <p className="mt-3 max-w-[390px] text-[14.5px] leading-[1.65] text-muted">
          A Daily gives you one fresh page every day, whatever happened. Or make your own and shape it how you like.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2.5">
          <ToolButton primary onClick={onDaily} className="h-10 px-4">
            Start a Daily journal
          </ToolButton>
          <ToolButton onClick={onOwn} className="h-10 px-4">
            Make my own
          </ToolButton>
        </div>
      </div>
    </section>
  );
}

/**
 * The settings that act on the whole app: text size and motion as attributes on the page, the
 * page hidden while the window is in the background, and locking after a while without use
 * (unsaved changes are saved first, then the keys leave memory).
 */
function useSettingsEffects(store: ReturnType<typeof useJournals>, onLock: () => void) {
  const { textSize, motion, hideOnBlur, lockAfter } = store.settings;
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.text = textSize;
    root.dataset.motion = motion ? "on" : "off";
  }, [textSize, motion]);

  useEffect(() => {
    if (!hideOnBlur) return;
    const hide = () => document.body.classList.add("hidden-page");
    const show = () => document.body.classList.remove("hidden-page");
    addEventListener("blur", hide);
    addEventListener("focus", show);
    return () => {
      removeEventListener("blur", hide);
      removeEventListener("focus", show);
      show();
    };
  }, [hideOnBlur]);

  const flush = useRef(store.flushAll);
  flush.current = store.flushAll;
  const lock = useRef(onLock);
  lock.current = onLock;
  useEffect(() => {
    if (!lockAfter) return;
    let last = Date.now();
    const seen = () => (last = Date.now());
    const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    for (const e of events) addEventListener(e, seen, { passive: true });
    const timer = setInterval(() => {
      if (Date.now() - last < lockAfter * 60_000) return;
      clearInterval(timer);
      void flush.current().finally(() => lock.current());
    }, 15_000);
    return () => {
      clearInterval(timer);
      for (const e of events) removeEventListener(e, seen);
    };
  }, [lockAfter]);
}


/** The phone's bottom navigation outside the editor: Today, Calendar, Memories and Search. */
function JournalTabs({
  active,
  onToday,
  onCalendar,
  onMemories,
  onSearch,
}: {
  active: string;
  onToday: () => void;
  onCalendar: () => void;
  onMemories: () => void;
  onSearch: () => void;
}) {
  const tabs = [
    { id: "today", label: "Today", icon: "file", run: onToday },
    { id: "calendar", label: "Calendar", icon: "grid", run: onCalendar },
    { id: "memories", label: "Memories", icon: "pin", run: onMemories },
    { id: "search", label: "Search", icon: "search", run: onSearch },
  ] as const;
  return (
    <nav aria-label="Journal sections" className="journal-bottom-nav">
      {tabs.map((t) => (
        <button key={t.id} type="button" aria-current={active === t.id ? "page" : undefined} onClick={t.run}>
          <Icon name={t.icon} />
          {t.label}
        </button>
      ))}
    </nav>
  );
}
