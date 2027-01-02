import { useDay, UNDO_MS, DELETE_UNDO_MS } from "./taskAppConstants";
import { animateTaskRemoval } from "./deleteMotion";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePhone } from "../device";
import { setClock, setWeekStart } from "./dates";
import { type QuickDefaults } from "./QuickAdd";
import { appPath, routePath } from "../base";
import { useTasks, type Backend } from "./store";
import type { RowContext } from "./TaskRow";
import { type PickerFocus } from "./DatePicker";
import { useReminderSync } from "./reminders";
import { type DetailFocus } from "./Detail";
import { useColumns } from "./Columns";
import { type Task } from "./types";
import { bySection, counts as countAll, inList, logbook as logbookOf, sortLists, tagNames, today as todayOf, upcoming as upcomingOf, viewFromPath, viewPath, withTag, type View } from "./views";

export function useTasksState({
  backend,
  settingsAt,
  onUsage,
  remote = true,
}: {
  backend: Backend;
  /** The account parts of settings (profile, security, plan); none on sample data. */
  account?: (close: () => void, section?: string) => React.ReactNode;
  /** Open settings at this part straight away (coming back from the payment page). */
  settingsAt?: string;
  onUsage?: (bytes: number) => void;
  remote?: boolean;
  /** The signed-in account initial shown on the app rail's account button. */
  accountInitial?: string;
}) {
  const store = useTasks(backend, onUsage);
  const { prefs } = store;
  // Settings that change how dates read, before anything is drawn.
  setClock(prefs.clock);
  setWeekStart(prefs.weekStart);
  const [reminderError, setReminderError] = useState<string | null>(null);
  useReminderSync(
    store.tasks,
    store.status === "ready",
    remote,
    { dateOnlyTime: prefs.dateOnlyTime, quiet: prefs.quiet },
    setReminderError,
  );
  const [settings, setSettings] = useState<string | null>(settingsAt ?? null);
  const onSettings = useCallback(() => setSettings((s) => (s === null ? "" : null)), []);
  // The notification's snooze buttons are drawn by the service worker, which can't read the
  // encrypted settings: it gets the choices (and nothing else) through its own cache.
  const snoozeKey = prefs.snooze.join(",");
  useEffect(() => {
    if (!remote || typeof caches === "undefined") return;
    void caches
      .open("prefill-prefs-tasks")
      .then((c) => c.put("/__prefs", new Response(JSON.stringify({ snooze: prefs.snooze, morning: prefs.dateOnlyTime ?? "09:00" }), { headers: { "Content-Type": "application/json" } })))
      .catch(() => {});
  }, [remote, snoozeKey, prefs.dateOnlyTime]); // eslint-disable-line react-hooks/exhaustive-deps
  const phone = usePhone();
  const day = useDay();
  const [view, setView] = useState<View>(() => viewFromPath(routePath()));
  const [quick, setQuick] = useState<QuickDefaults | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [recent, setRecent] = useState<ReadonlySet<string>>(new Set());
  const [lastDone, setLastDone] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [detailFocus, setDetailFocus] = useState<DetailFocus>(null);
  const [picker, setPicker] = useState<{ id: string; focus: PickerFocus } | null>(null);
  /** The Notes link (N) or place reminder (O) dialog, for one task. */
  const [extra, setExtra] = useState<{ id: string; kind: "place" } | null>(null);
  const [deleted, setDeleted] = useState<Task | null>(null);
  const [palette, setPalette] = useState(false);
  const [help, setHelp] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [weekly, setWeekly] = useState(false);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const deletedTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  // ── navigation: each view has its own address, and Back works
  const go = useCallback((v: View) => {
    if (appPath(viewPath(v)) !== location.pathname) history.pushState(null, "", appPath(viewPath(v)));
    setView(v);
    setSelected(null);
    setOpen(null);
    document.querySelector("main")?.scrollTo(0, 0);
  }, []);
  useEffect(() => {
    const onPop = () => setView(viewFromPath(routePath()));
    addEventListener("popstate", onPop);
    if (routePath() === "/" || location.pathname === "") history.replaceState(null, "", appPath(viewPath(view)));
    return () => removeEventListener("popstate", onPop);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The phone app's "New task" shortcut from the home screen.
  useEffect(() => {
    if (new URLSearchParams(location.search).has("new")) {
      history.replaceState(null, "", location.pathname);
      setQuick({ list: "", due: null });
    }
  }, []);

  const lists = useMemo(() => sortLists(store.lists), [store.lists]);
  const listName = useCallback((id: string) => (id ? (lists.find((l) => l.id === id)?.data.name ?? null) : "Inbox"), [lists]);
  const c = useMemo(() => countAll(store.tasks, day), [store.tasks, day]);
  const tags = useMemo(() => tagNames(c), [c]);

  useEffect(()=>{
    if(store.status!=="ready")return
    const linked=store.tasks.find(t=>t.id===location.hash.slice(1))
    if(linked){setSelected(linked.id);setOpen(linked.id)}
  },[store.status])

  // A list or tag that went away (deleted on another device) sends you back to Today.
  useEffect(() => {
    if (store.status !== "ready") return;
    if (view.kind === "list" && !lists.some((l) => l.id === view.id)) go({ kind: "today" });
  }, [store.status, view, lists, go]);

  // ── completing, with a short window to undo
  const toggle = useCallback(
    (id: string) => {
      const t = store.tasks.find((x) => x.id === id);
      if (!t) return;
      const done = t.data.done === null;
      store.setDone(id, done);
      clearTimeout(timers.current.get(id));
      if (done) {
        setRecent((r) => new Set(r).add(id));
        setLastDone(id);
        timers.current.set(
          id,
          setTimeout(() => {
            store.expireUndo(id);
            setRecent((r) => {
              const n = new Set(r);
              n.delete(id);
              return n;
            });
            setLastDone((l) => (l === id ? null : l));
          }, UNDO_MS),
        );
      } else {
        setRecent((r) => {
          const n = new Set(r);
          n.delete(id);
          return n;
        });
        setLastDone((l) => (l === id ? null : l));
      }
    },
    [store],
  );
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  // ── deleting, with Undo for a few seconds (it comes back as a new copy)
  const removeTask = useCallback(
    (id: string) => {
      const t = store.tasks.find((x) => x.id === id);
      if (!t) return;
      animateTaskRemoval(id);
      void store.removeTask(id);
      setOpen((o) => (o === id ? null : o));
      setSelected((s) => (s === id ? null : s));
      setDeleted(t.data);
      clearTimeout(deletedTimer.current);
      deletedTimer.current = setTimeout(() => setDeleted(null), DELETE_UNDO_MS);
    },
    [store, backend],
  );
  const restore = () => {
    if (!deleted) return;
    const id = store.addTask(deleted);
    setDeleted(null);
    setSelected(id);
  };
  const duplicate = (id: string) => {
    const t = store.tasks.find((x) => x.id === id);
    if (!t) return;
    // Files belong to one task: a copy leaves them behind.
    const copy = store.addTask({ ...t.data, title: t.data.title, done: null, files: [], created: Date.now(), order: t.data.order + 0.5 });
    setSelected(copy);
    setOpen(copy);
  };

  // ── what this view shows
  const showDone = prefs.showCompleted;
  const ctx: RowContext = {
    today: day,
    listName: (id) => listName(id),
    recent,
    showDone,
    selected,
    onToggle: toggle,
    onSelect: setSelected,
    onOpen: (id) => (setSelected(id), setOpen(id), setDetailFocus(null)),
    onTag: (name) => go({ kind: "tag", name }),
    hideTags: !prefs.showTags,
  };

  // Finished tasks stay in place according to the person's setting, in lists, boards and today.
  const todayView = useMemo(() => todayOf(store.tasks, day, recent, showDone), [store.tasks, day, recent, showDone]);
  const current = view.kind === "list" ? lists.find((l) => l.id === view.id) : undefined;
  const columns = useColumns(current, store.tasks, store.editList, store.editTask, section => {
    if (current) setQuick({ list: current.id, due: null, section });
  });
  const listView = useMemo(() => {
    if (view.kind === "inbox") return inList(store.tasks, "", recent, day, showDone);
    if (view.kind === "list") return inList(store.tasks, view.id, recent, day, showDone);
    if (view.kind === "tag") return withTag(store.tasks, view.name, recent, day, showDone);
    return null;
  }, [store.tasks, view, recent, showDone, day]);

  const [logList, setLogList] = useState<string | null>(null);
  const [logDays, setLogDays] = useState(30);
  const upcomingView = useMemo(() => (view.kind === "upcoming" ? upcomingOf(store.tasks, day, 14, recent) : null), [store.tasks, view.kind, day, recent]);
  const logbookView = useMemo(() => (view.kind === "logbook" ? logbookOf(store.tasks, day, logList, logDays) : null), [store.tasks, view.kind, day, logList, logDays, prefs.weekStart]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The rows on screen, top to bottom, for J and K. */
  const visible = useMemo(() => {
    if (view.kind === "today") return [...todayView.overdue, ...todayView.due].map((t) => t.id);
    if (upcomingView) return upcomingView.groups.flatMap((g) => g.tasks.map((t) => t.id));
    if (!listView) return [];
    const sections = view.kind === "list" ? (lists.find((l) => l.id === view.id)?.data.sections ?? []) : [];
    return bySection(listView.open, sections).flatMap((g) => g.tasks.map((t) => t.id));
  }, [view, todayView, listView, upcomingView, lists]);

  /** New tasks land where you are: due today on Today, in the list you have open. */
  const defaults = (): QuickDefaults => {
    const home = lists.some((l) => l.id === prefs.defaultList) ? prefs.defaultList : "";
    if (view.kind === "today") return { list: home, due: day };
    if (view.kind === "list") return { list: view.id, due: null };
    if (view.kind === "inbox") return { list: "", due: null };
    if (view.kind === "tag") return { list: home, due: null, tags: [view.name] };
    return { list: home, due: null };
  };

  // ── keys: C, Shift+C, J/K, X or Space, Z, G then I/T/U/L

  return { store, prefs, reminderError, setReminderError, settings, setSettings, onSettings, phone, day, view, quick, setQuick, selected, setSelected, lastDone, collapsed, setCollapsed, open, setOpen, detailFocus, setDetailFocus, picker, setPicker, extra, setExtra, deleted, palette, setPalette, help, setHelp, planning, setPlanning, weekly, setWeekly, focusId, setFocusId, moreOpen, setMoreOpen, go, lists, listName, c, tags, toggle, removeTask, restore, duplicate, showDone, ctx, todayView, current, columns, listView, logList, setLogList, setLogDays, upcomingView, logbookView, visible, defaults };
}
