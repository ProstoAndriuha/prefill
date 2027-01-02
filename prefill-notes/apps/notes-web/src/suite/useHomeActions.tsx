
import { RailGlyph } from "../AppRail";
import { handOffTo } from "../cross";

import { persistTaskToggle, planTaskToggle, type HomeTaskRec as TaskRec } from "./home-tasks";

import { write, type Item } from "./storage";

import type { HomeProps } from "./useHomePreferences";
import type { useHomePreferences } from "./useHomePreferences";
import type { useHomeLibrary } from "./useHomeLibrary";
import type { useHomeActivity } from "./useHomeActivity";

export function useHomeActions(previous: HomeProps & ReturnType<typeof useHomePreferences> & ReturnType<typeof useHomeLibrary> & ReturnType<typeof useHomeActivity>) {
  const {
    widgets,
    setNotes,
    setTasks,
    capture,
    setCapture,
    captureKind,
    setSaved,
    busy,
    setBusy,
    setError,
    today,
    todayTasks,
    progress,
    meterCells,
    meterOn,
  } = previous;
  async function toggleTask(t: TaskRec) {
    const nowMs = Date.now();
    const { next } = planTaskToggle(t, nowMs, today);
    setError("");
    setTasks((all) => all.map((x) => (x.id === t.id ? { ...x, data: next } : x)));
    try {
      const { updated, created } = await persistTaskToggle(
        t,
        (item) => write({ ...item, data: item.data as unknown as Item["data"] }),
        nowMs,
        today,
      );
      setTasks((all) => {
        const mapped = all.map((x) => (x.id === t.id ? updated : x));
        if (!created) return mapped;
        return [created, ...mapped.filter((x) => x.id !== created.id)];
      });
    } catch {
      setTasks((all) => all.map((x) => (x.id === t.id ? t : x)));
      setError("Could not update the task. Try again.");
    }
  }

  async function saveCapture() {
    const text = capture.trim();
    if (!text || busy) return;
    setError("");
    const id = crypto.randomUUID();
    const nowMs = Date.now();
    const lines = text.split("\n");
    const firstLine = lines[0].replace(/^#+\s*/, "").trim();
    const kind = captureKind;
    if (kind === "task") {
      const data = {
        type: "task",
        title: firstLine.slice(0, 200) || "Untitled",
        notes: lines.slice(1).join("\n").trim(),
        list: "",
        due: null,
        time: null,
        priority: 0,
        repeat: null,
        remind: null,
        tags: [],
        subtasks: [],
        estimate: null,
        section: null,
        files: [],
        place: null,
        done: null,
        order: nowMs,
        created: nowMs,
        updated: nowMs,
      };
      // Optimistically show immediately, then persist in background.
      setTasks((all) => [{ id, version: 1, data: data as unknown as TaskRec["data"] }, ...all]);
      setCapture("");
      setSaved({ id, text: firstLine, kind: "task" });
      setBusy(true);
      try {
        const res = await write({ id, source: "tasks", version: 0, data: data as unknown as Item["data"] });
        setTasks((all) => all.map((t) => (t.id === id ? { ...t, version: res.version } : t)));
      } catch {
        setTasks((all) => all.filter((t) => t.id !== id));
        setCapture(text);
        setSaved(null);
        setError("Could not add the task. Check your connection and try again.");
      } finally {
        setBusy(false);
      }
    } else {
      const data = { type: "page", notebook: "", title: firstLine.slice(0, 120) || "Untitled", body: text, created: nowMs, updated: nowMs };
      setNotes((all) => [{ id, version: 1, data }, ...all]);
      setCapture("");
      setSaved({ id, text: firstLine, kind: "note" });
      setBusy(true);
      try {
        const res = await write({ id, source: "notes", version: 0, data: data as unknown as Item["data"] });
        setNotes((all) => all.map((n) => (n.id === id ? { ...n, version: res.version } : n)));
      } catch {
        setNotes((all) => all.filter((n) => n.id !== id));
        setCapture(text);
        setSaved(null);
        setError("Could not save the note. Check your connection and try again.");
      } finally {
        setBusy(false);
      }
    }
  }

  const todayPanel = widgets.tasks ? (
    <section key="today" aria-labelledby="home-today" className="home-panel home-panel--today" data-widget="today">
      <div className="home-panel-head">
        <h2 id="home-today" className="home-panel-title">Today</h2>
        <div className="home-progress" aria-label={`${progress.finished} of ${progress.total} done today`}>
          <span className="home-meter" aria-hidden="true">
            {Array.from({ length: meterCells }, (_, i) => (
              <i key={i} className={i < meterOn ? "on" : ""} />
            ))}
          </span>
          <span className="home-progress-count">
            {progress.finished}
            <span>/{progress.total}</span>
          </span>
        </div>
      </div>
      {todayTasks.length === 0 ? (
        <div className="home-today-empty">
          <span className="home-empty-mark" aria-hidden="true">
            <RailGlyph id="tasks" size={20} />
          </span>
          <div>
            <p className="home-empty-title">{progress.finished ? "All done for today." : "Nothing due today."}</p>
            <p className="home-empty small">
              {progress.finished ? `${progress.finished} ${progress.finished === 1 ? "task" : "tasks"} finished. Nothing else is due.` : "Tasks due today or overdue will show up here."}
            </p>
          </div>
        </div>
      ) : (
        <ul className="home-tasks">
          {todayTasks.slice(0, 5).map((t) => (
            <li key={t.id} className="home-task">
              <button type="button" className="home-task-check" aria-label={`Complete: ${t.data.title || "Untitled"}`} aria-pressed={false} onClick={() => void toggleTask(t)}>
                <span aria-hidden />
              </button>
              <button type="button" className="home-task-main" onClick={() => void handOffTo("tasks", `/tasks/#${t.id}`)}>
                <span className="home-task-copy">
                  <span className="home-task-title">{t.data.title || "Untitled"}</span>
                  <span className="home-task-meta">
                    <span className={t.data.due === today ? "is-today" : "is-overdue"}>{t.data.due === today ? "Today" : "Overdue"}</span>
                    {t.data.time ? <span> · {t.data.time}</span> : null}
                    {(t.data.priority ?? 0) > 0 ? <span> · P{t.data.priority}</span> : null}
                  </span>
                </span>
                <span className="home-task-go" aria-hidden="true">
                  →
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="home-panel-foot" onClick={() => void handOffTo("tasks")}>
        <span>Open Tasks</span>
        <span aria-hidden="true">→</span>
        {todayTasks.length > 5 ? <em>{todayTasks.length - 5} more</em> : null}
      </button>
    </section>
  ) : null;

  return {
    saveCapture,
    todayPanel,
  };
}
