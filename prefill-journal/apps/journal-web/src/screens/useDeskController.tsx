import { type Action } from "./Actions";
import { useEffect, useRef, useState } from "react";
import type { Me } from "../api";
import { usePhone } from "../device";
import { localDay, pageDays, wordCount } from "../journal/look";
import { useJournals } from "../journal/store";
import type { Entry, Journal } from "../journal/types";
import { useTheme } from "../theme";
import { FormError, Loading, ToolButton } from "../ui";
import { ribbonDay } from "./Editor";
import { type Place } from "./Sidebar";
import { useSettingsEffects } from "./DeskNavigation";

export type View =
  | { kind: "home" }
  | { kind: "page"; id: string; day?: string }
  | { kind: "calendar"; focus?: string; journal?: string }
  | { kind: "memories" }
  | { kind: "new"; name: string }
  | { kind: "edit"; id: string }
  | { kind: "settings" };

export { SAVE_LABEL } from "./deskLabels";

export function useDeskController({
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

  return {
    __model: true as const,
    me,
    onOpenSecurity,
    store,
    phone,
    view,
    showList,
    setShowList,
    sidebar,
    setSidebar,
    setAction,
    browse,
    search,
    today,
    show,
    openDay,
    openJournal,
    newJournal,
    goToday,
    opened,
    openedDay,
    place,
    bare,
    onLogout,
    theme,
    searching,
    setSearching,
    action,
    undo,
    setUndo,
    notice,
    setNotice,
    filter,
    details,
    trashed,
    openToday,
    editing,
    home,
    previous,
    setView,
    lastSurprise,
    setLastSurprise,
    onDesk,
    words,
    written,
  };
}

export type DeskModel = Extract<ReturnType<typeof useDeskController>, { __model: true }>;
