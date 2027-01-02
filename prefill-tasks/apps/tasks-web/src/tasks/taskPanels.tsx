import { Fragment } from "react";
import { modName } from "../platform";
import { handOffTo } from "../cross";
import { QuickAdd } from "./QuickAdd";
import { AppRail } from "../AppRail";
import { Sidebar } from "./Sidebar";
import { DatePicker } from "./DatePicker";
import { Palette, type Command } from "./Palette";
import { Shortcuts } from "./Shortcuts";
import { Detail } from "./Detail";
import { PlaceDialog } from "./Extras";
import { PlanDay } from "./PlanDay";
import { FocusMode } from "./Focus";
import { WeeklyReview } from "./WeeklyReview";
import type { TasksAppModel } from "./useTasksAppController";

export function taskPanels(model: TasksAppModel, openQuick: () => void) {
  const {
    backend, accountInitial, store, prefs, reminderError,
    setReminderError, setSettings, onSettings, phone, day,
    view, quick, setQuick, selected, setSelected,
    lastDone, collapsed, setCollapsed, open, setOpen,
    detailFocus, setDetailFocus, picker, setPicker, extra,
    setExtra, deleted, palette, setPalette, help,
    setHelp, planning, setPlanning, weekly, setWeekly,
    focusId, setFocusId, go, lists, c,
    tags, toggle, removeTask, restore, duplicate,
    columns,
  } = model;
  const sidebar = (
    <Sidebar
      view={view}
      go={go}
      lists={lists}
      tags={tags}
      counts={c}
      save={store.save}
      onAddList={(n) => go({ kind: "list", id: store.addList(n) })}
      onSettings={onSettings}
      onCollapse={() => setCollapsed(true)}
    />
  );

  const openTask = open ? store.tasks.find((t) => t.id === open) : undefined;
  const detail = openTask && (
    <Detail
      key={openTask.id}
      task={openTask}
      lists={lists}
      today={day}
      phone={phone}
      focus={detailFocus}
      onEdit={(patch) => store.editTask(openTask.id, patch)}
      onToggle={() => toggle(openTask.id)}
      onDelete={() => removeTask(openTask.id)}
      onDuplicate={() => duplicate(openTask.id)}
      onTag={(name) => go({ kind: "tag", name })}
      onPick={(focus) => setPicker({ id: openTask.id, focus })}
      onClose={() => setOpen(null)}
      files={backend.files}
      onPlace={() => setExtra({ id: openTask.id, kind: "place" })}
      onFocusDone={() => setDetailFocus(null)}
      onFocusMode={() => setFocusId(openTask.id)}
    />
  );
  const extraTask = extra ? store.tasks.find((t) => t.id === extra.id) : undefined;
  const extraEl =
    extraTask &&
    extra!.kind === "place" && (
      <PlaceDialog
        title={extraTask.data.title}
        current={extraTask.data.place}
        places={prefs.places}
        onSave={(place) => store.editTask(extraTask.id, { place })}
        onPlaces={(places) => store.setPrefs({ places })}
        onClose={() => setExtra(null)}
      />
    );
  const pickerTask = picker ? store.tasks.find((t) => t.id === picker.id) : undefined;
  const datePicker = pickerTask && (
    <DatePicker
      title={pickerTask.data.title}
      today={day}
      focus={picker!.focus}
      initial={{ due: pickerTask.data.due, time: pickerTask.data.time, repeat: pickerTask.data.repeat, remind: pickerTask.data.remind }}
      remindDefault={prefs.remindDefault}
      onSet={(sched) => (store.editTask(pickerTask.id, sched), setPicker(null))}
      onClose={() => setPicker(null)}
    />
  );
  const toast = lastDone && !deleted ? (
    <div role="status" className="fixed bottom-6 left-1/2 z-30 flex -translate-x-1/2 gap-4 whitespace-nowrap bg-ink px-4 py-3 text-sm text-paper max-md:bottom-36">
      Task completed <button className="underline" onClick={()=>toggle(lastDone)}>Undo</button>
    </div>
  ) : deleted ? (
    <div role="status" className="task-delete-toast fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-4 border border-ink bg-ink px-4 py-2.5 text-[14px] text-paper shadow-[3px_3px_0_var(--color-hair)] max-md:bottom-24">
      <span className="max-w-[40ch] truncate">{`Deleted "${deleted.title || "Untitled"}"`}</span>
      <button type="button" onClick={restore} className="font-mono text-[13px] underline underline-offset-4">
        Undo
      </button>
    </div>
  ) : reminderError && (
    <div role="alert" className="task-delete-toast fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-4 border border-ink bg-ink px-4 py-2.5 text-[14px] text-paper shadow-[3px_3px_0_var(--color-hair)] max-md:bottom-24 max-md:w-[min(92%,440px)]">
      <span>{reminderError}</span>
      <button type="button" onClick={() => setReminderError(null)} className="font-mono text-[13px] underline underline-offset-4">
        Dismiss
      </button>
    </div>
  );

  const sel = selected ? store.tasks.find((t) => t.id === selected) : undefined;
  const commands: Command[] = [
    { id: "new", label: "New task", keys: ["C"], run: openQuick },
    { id: "plan", label: "Plan my day", run: () => setPlanning(true) },
    { id: "weekly", label: "Weekly review", run: () => setWeekly(true) },
    ...(sel
      ? [
          { id: "focus", label: "Focus on selected task", run: () => setFocusId(sel.id) },
          { id: "done", label: sel.data.done === null ? "Complete selected task" : "Reopen selected task", keys: ["X"], run: () => toggle(sel.id) },
          { id: "date", label: "Set date for selected task", keys: ["D"], run: () => setPicker({ id: sel.id, focus: "date" }) },
          { id: "tag", label: "Add tag to selected task", keys: ["T"], run: () => (setOpen(sel.id), setDetailFocus("tag")) },
          { id: "move", label: "Move selected task to a list", keys: ["M"], run: () => (setOpen(sel.id), setDetailFocus("list")) },
          { id: "estimate", label: "Estimate the selected task", keys: ["E"], run: () => (setOpen(sel.id), setDetailFocus("estimate")) },
          { id: "place", label: "Remind at a place", keys: ["O"], run: () => (setOpen(sel.id), setExtra({ id: sel.id, kind: "place" })) },
          { id: "file", label: "Attach a file to selected task", keys: ["F"], run: () => (setOpen(sel.id), setDetailFocus("file")) },
          { id: "del", label: "Delete selected task", keys: ["Del"], run: () => removeTask(sel.id) },
        ]
      : []),
    { id: "today", label: "Go to Today", keys: ["G", "T"], run: () => go({ kind: "today" }) },
    { id: "inbox", label: "Go to Inbox", keys: ["G", "I"], run: () => go({ kind: "inbox" }) },
    { id: "upcoming", label: "Go to Upcoming", keys: ["G", "U"], run: () => go({ kind: "upcoming" }) },
    { id: "logbook", label: "Go to Logbook", keys: ["G", "L"], run: () => go({ kind: "logbook" }) },
    { id: "calendar", label: "Go to Calendar", keys: ["G", "C"], run: () => go({ kind: "calendar" }) },
    { id: "list", label: "New list", run: () => go({ kind: "list", id: store.addList("New list") }) },
    ...(phone ? [] : [{ id: "sidebar", label: collapsed ? "Show sidebar" : "Hide sidebar", run: () => setCollapsed((c) => !c) }]),
    { id: "go-journal", label: "Write today's journal (Journal)", run: () => void handOffTo("journal") },
    { id: "go-notes", label: "Open Notes", run: () => void handOffTo("notes") },
    { id: "go-drive", label: "Open Drive", run: () => void handOffTo("drive") },
    { id: "settings", label: "Account & settings", keys: [modName, ","], run: onSettings },
    { id: "keys", label: "Keyboard shortcuts", keys: ["?"], run: () => setHelp(true) },
  ];
  const paletteEl = palette && (
    <Palette
      tasks={store.tasks}
      lists={lists}
      tags={c.tags}
      today={day}
      commands={commands}
      onTask={(t) => {
        go(t.data.list ? { kind: "list", id: t.data.list } : { kind: "inbox" });
        setSelected(t.id);
        setOpen(t.id);
        setDetailFocus(null);
      }}
      onList={(id) => go(id ? { kind: "list", id } : { kind: "inbox" })}
      onTag={(name) => go({ kind: "tag", name })}
      onClose={() => setPalette(false)}
    />
  );
  const helpEl = help && <Shortcuts onClose={() => setHelp(false)} />;

  const quickAdd = quick && <QuickAdd defaults={quick} today={day} lists={lists} sentence={prefs.sentence} remindDefault={prefs.remindDefault} onAdd={(t) => store.addTask(t)} onClose={() => setQuick(null)} />;
  const planEl = planning && (
    <PlanDay
      tasks={store.tasks}
      lists={lists}
      today={day}
      prefs={prefs}
      onSchedule={(id, due, time) => store.editTask(id, { due, time })}
      onPrefs={(patch) => store.setPrefs(patch)}
      onClose={() => setPlanning(false)}
    />
  );
  const weeklyEl = weekly && (
    <WeeklyReview
      tasks={store.tasks}
      today={day}
      lists={lists}
      onOpenTask={(id) => {
        const t = store.tasks.find((x) => x.id === id);
        setWeekly(false);
        if (t) {
          go(t.data.list ? { kind: "list", id: t.data.list } : { kind: "inbox" });
          setSelected(t.id);
          setOpen(t.id);
        }
      }}
      onSendDraft={(text) => {
        try {
          localStorage.setItem("prefill-journal-draft", JSON.stringify({ day, body: text }));
        } catch {
          /* storage blocked: still open Journal */
        }
        void handOffTo("journal");
      }}
      onClose={() => setWeekly(false)}
    />
  );
  const focusTask = focusId ? store.tasks.find((t) => t.id === focusId) : undefined;
  const focusEl = focusTask && (
    <FocusMode
      key={focusTask.id}
      task={focusTask}
      today={day}
      onEdit={(patch) => store.editTask(focusTask.id, patch)}
      onToggle={() => toggle(focusTask.id)}
      onClose={() => setFocusId(null)}
    />
  );

  const rail = (
    <AppRail
      current="tasks"
      onSearch={() => setPalette(true)}
      onSettings={onSettings}
      onAccount={() => setSettings("profile")}
      accountInitial={accountInitial}
    />
  );

  // Actions opened from a task must remain mounted in every layout.
  const overlays = (
    <Fragment key="task-overlays">
      {columns.overlay}
      {quickAdd}
      {datePicker}
      {extraEl}
      {planEl}
      {weeklyEl}
      {focusEl}
      {paletteEl}
      {helpEl}
      {toast}
    </Fragment>
  );

  return { sidebar, detail, rail, overlays };
}
