import { useEffect, useState } from "react";

import type { Me } from "../api";

import { type HomeTaskRec as TaskRec } from "./home-tasks";
import { loadPrivacy, savePrivacy, type HomePrivacy } from "./privacy";
import { peekReadAll, readAll, type Item } from "./storage";
import { NoteRec, JournalRec, WidgetId, Widgets, WIDGET_KEY, loadWidgets, todayKey } from "./home-tools";
export type HomeProps = { me: Me; items: Item[]; onOpenItem: (item: Item) => void; search: string };

export function useHomePreferences(previous: HomeProps) {
  const {
    me,
  } = previous;
  const [widgets, setWidgets] = useState<Widgets>(loadWidgets);
  const [privacy, setPrivacy] = useState<HomePrivacy>(loadPrivacy);
  const [revealed, setRevealed] = useState(false);
  const [notes, setNotes] = useState<NoteRec[]>(() => (peekReadAll("notes") ?? []).filter((r) => r.data.type === "page" && !r.data.trash) as unknown as NoteRec[]);
  const [journals, setJournals] = useState<JournalRec[]>(() => (peekReadAll("journal") ?? []).filter((r) => r.data.type === "page" && typeof r.data.day === "string") as unknown as JournalRec[]);
  const [tasks, setTasks] = useState<TaskRec[]>(() => (peekReadAll("tasks") ?? []).filter((r) => r.data.type === "task") as unknown as TaskRec[]);
  const [capture, setCapture] = useState("");
  const [captureKind, setCaptureKind] = useState<"note" | "task">("note");
  const [saved, setSaved] = useState<{ id: string; text: string; kind: "note" | "task" } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [now] = useState(() => new Date());
  const today = todayKey(now);

  useEffect(() => {
    let live = true;
    void Promise.allSettled([readAll("notes"), readAll("journal"), readAll("tasks")]).then(([n, j, t]) => {
      if (!live) return;
      if (n.status === "fulfilled") setNotes(n.value.filter((r) => r.data.type === "page" && !r.data.trash) as unknown as NoteRec[]);
      if (j.status === "fulfilled") setJournals(j.value.filter((r) => r.data.type === "page" && typeof r.data.day === "string") as unknown as JournalRec[]);
      if (t.status === "fulfilled") setTasks(t.value.filter((r) => r.data.type === "task") as unknown as TaskRec[]);
    });
    return () => {
      live = false;
    };
  }, []);

  const saveWidgets = (next: Widgets) => {
    setWidgets(next);
    try {
      localStorage.setItem(WIDGET_KEY, JSON.stringify(next));
    } catch {
      /* private mode */
    }
  };
  const updatePrivacy = (next: HomePrivacy) => {
    setPrivacy(next);
    savePrivacy(next);
    if (next.privateMode) setRevealed(false);
  };
  const moveWidget = (id: WidgetId, dir: -1 | 1) => {
    const layout = [...widgets.layout];
    const i = layout.indexOf(id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= layout.length) return;
    [layout[i], layout[j]] = [layout[j], layout[i]];
    saveWidgets({ ...widgets, layout });
  };

  const hour = now.getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const name = me.user.email.split("@")[0].replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  const dateLine = now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  const privateMode = privacy.privateMode;
  const journalTextVisible = !privateMode && (privacy.journalPreviews || revealed);
  const canRevealJournal = !privateMode && !privacy.journalPreviews;

  return {
    widgets,
    privacy,
    revealed,
    setRevealed,
    notes,
    setNotes,
    journals,
    tasks,
    setTasks,
    capture,
    setCapture,
    captureKind,
    setCaptureKind,
    saved,
    setSaved,
    busy,
    setBusy,
    error,
    setError,
    today,
    saveWidgets,
    updatePrivacy,
    moveWidget,
    greeting,
    name,
    dateLine,
    privateMode,
    journalTextVisible,
    canRevealJournal,
  };
}
