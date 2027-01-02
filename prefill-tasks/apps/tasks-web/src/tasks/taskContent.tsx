import { LogbookScreen, UpcomingScreen } from "./Timeline";
import { ListScreen, ListsScreen, TodayScreen } from "./ListScreens";
import { TagScreen } from "./TagScreen";
import { Board } from "./Board";
import { Calendar } from "./Calendar";
import { Heading } from "./ListScreens";
import { PATTERNS, type Entry, type Task } from "./types";
import { bySection, orderBetween, retag } from "./views";
import { ListMenu } from "./TaskListMenu";
import type { TasksAppModel } from "./useTasksAppController";

export function taskContent(model: TasksAppModel) {
  const { store, prefs, phone, day, view, setQuick, setPicker, setPlanning, go, lists, listName, c, tags, removeTask, duplicate, showDone, ctx, todayView, current, columns, listView, logList, setLogList, setLogDays, upcomingView, logbookView, defaults } = model;
  const openQuick = () => setQuick(defaults());
  const wide = (view.kind === "list" && current?.data.layout === "board") || view.kind === "calendar";
  const retagAll = (from: string, to: string) => {
    for (const [id, next] of retag(store.tasks, from, to)) store.editTask(id, { tags: next });
  };

  const countLabel = (v: { open: Entry<Task>[]; done: Entry<Task>[] }) => {
    const open = v.open.filter((t) => t.data.done === null).length;
    const done = v.open.length - open;
    return `${open} open${done ? ` · ${done} done` : ""}`;
  };

  const listHeaderRight = (l: (typeof lists)[number]) => (
    <div className="list-switch flex flex-wrap items-center gap-2">
      <button className="nbtn" onClick={() => columns.open("add")}>+ Add {l.data.layout === "board" ? "column" : "section"}</button>
      <div role="group" aria-label="Show as" className="flex border border-ink font-mono text-[12px] [&>button]:h-[30px] [&>button]:px-3 [&>button[aria-pressed=true]]:bg-ink [&>button[aria-pressed=true]]:text-paper">
        <button type="button" aria-pressed={l.data.layout !== "board"} onClick={() => store.editList(l.id, { layout: "list" })}>
          List
        </button>
        <button type="button" aria-pressed={l.data.layout === "board"} onClick={() => store.editList(l.id, { layout: "board" })} className="border-l border-ink">
          Board
        </button>
      </div>
      <ListMenu
        name={l.data.name}
        showCompleted={showDone}
        onShowCompleted={(showCompleted) => store.setPrefs({ showCompleted })}
        onRename={(n) => store.renameList(l.id, n)}
        onDuplicate={() => {
          const id = store.duplicateList(l.id);
          if (id) go({ kind: "list", id });
        }}
        onIcon={() => store.editList(l.id, { pattern: (l.data.pattern + 1) % PATTERNS.length })}
        onDelete={() => (void store.removeList(l.id), go({ kind: "inbox" }))}
      />
    </div>
  );

  let title = "Today";
  let body: React.ReactNode;
  switch (view.kind) {
    case "today":
      body = (
        <TodayScreen
          v={todayView}
          ctx={ctx}
          day={day}
          onAdd={openQuick}
          onUpcoming={() => go({ kind: "upcoming" })}
          onMoveAll={() => todayView.openOverdue.forEach((t) => store.editTask(t.id, { due: day }))}
          onPlan={() => setPlanning(true)}
          dayHours={prefs.dayHours ?? 8}
        />
      );
      break;
    case "inbox":
      title = "Inbox";
      body = <ListScreen title="Inbox" sub={`${countLabel(listView!)} · no list yet`} v={listView!} ctx={{ ...ctx, hideList: true }} onAdd={openQuick} addLabel="Add to Inbox" empty="inbox" />;
      break;
    case "list":
      title = current?.data.name ?? "List";
      if (current && current.data.layout === "board") {
        const list = current;
        body = (
          <>
            <Heading title={list.data.name || "Untitled list"} sub={`${countLabel(listView!)} · ${Math.max(1, list.data.sections.length)} ${list.data.sections.length > 1 ? "columns" : "column"}`} swatch={list.data.pattern} right={listHeaderRight(list)} />
            <Board
              tasks={listView!.open}
              sections={list.data.sections}
              ctx={{ ...ctx, hideList: true }}
              onAdd={(section) => setQuick({ list: list.id, due: null, section })}
              controls={columns}
              onDelete={removeTask}
              onDuplicate={duplicate}
              onSchedule={id => setPicker({ id, focus: "date" })}
              onMove={(id, section, index) => {
                const col = bySection(listView!.open, list.data.sections).find((g) => (g.section?.id ?? null) === section)?.tasks.filter((t) => t.id !== id) ?? [];
                store.editTask(id, { section, order: orderBetween(col[index - 1]?.data.order, col[index]?.data.order) });
              }}
            />
          </>
        );
        break;
      }
      body = current ? (
        <ListScreen
          title={current.data.name || "Untitled list"}
          sub={countLabel(listView!)}
          swatch={current.data.pattern}
          v={listView!}
          ctx={{ ...ctx, hideList: true }}
          onAdd={openQuick}
          addLabel={`Add to ${current.data.name}`}
          empty="list"
          sections={current.data.sections}
          controls={columns}
          onAddIn={(section) => setQuick({ list: current.id, due: null, section })}
          headerRight={listHeaderRight(current)}
        />
      ) : null;
      break;
    case "tag":
      title = `#${view.name}`;
      body = (
        <TagScreen
          key={view.name}
          name={view.name}
          tasks={store.tasks}
          allTags={tags}
          lists={lists}
          ctx={ctx}
          onAdd={() => setQuick({ ...defaults(), tags: [view.name] })}
          onRename={(to) => {
            for (const [id, next] of retag(store.tasks, view.name, to)) store.editTask(id, { tags: next });
            go({ kind: "tag", name: to });
          }}
          onDelete={() => {
            for (const [id, next] of retag(store.tasks, view.name, "")) store.editTask(id, { tags: next });
            go({ kind: "today" });
          }}
        />
      );
      break;
    case "lists":
      title = "Lists";
      body = (
        <ListsScreen
          lists={lists}
          counts={c.lists}
          tags={tags}
          tagCounts={c.tags}
          onOpen={(id) => go({ kind: "list", id })}
          onAddList={(n) => go({ kind: "list", id: store.addList(n) })}
          onOpenTag={(name) => go({ kind: "tag", name })}
        />
      );
      break;
    case "upcoming":
      title = "Upcoming";
      body = <UpcomingScreen v={upcomingView!} ctx={ctx} day={day} onCalendar={() => go({ kind: "calendar" })} />;
      break;
    case "calendar":
      title = "Calendar";
      body = <Calendar tasks={store.tasks} today={day} ctx={ctx} phone={phone} onSchedule={(id, due, time) => store.editTask(id, { due, time })} onEstimate={(id, estimate) => store.editTask(id, { estimate })} />;
      break;
    case "logbook":
      title = "Logbook";
      body = (
        <LogbookScreen
          v={logbookView!}
          day={day}
          lists={lists}
          list={logList}
          setList={setLogList}
          listName={listName}
          onReopen={(id) => store.setDone(id, false)}
          onShowMore={() => setLogDays(3650)}
        />
      );
      break;
  }

  return { openQuick, wide, retagAll, title, body };
}
