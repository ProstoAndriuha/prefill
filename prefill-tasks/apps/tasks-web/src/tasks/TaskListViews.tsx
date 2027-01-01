import type { ColumnControls } from "./Columns";
import { useState } from "react";
import { Chevron, Plus, Swatch } from "./pixels";
import { TaskRow, type RowContext } from "./TaskRow";
import { PATTERNS, type Entry, type List } from "./types";
import { bySection, minutesLeft, type ListView } from "./views";
import { durationLabel } from "./dates";
import type { Section } from "./types";
import { BlankArt, Empty, InboxArt } from "./Empty";
import { Group, AddRow, DoneToggle, Heading } from "./TaskListControls";

export function ListScreen({
  title,
  sub,
  swatch,
  v,
  ctx,
  onAdd,
  addLabel,
  empty,
  headerRight,
  sections = [],
  controls,
  onAddIn,
}: {
  title: string;
  sub: string;
  swatch?: number;
  v: ListView;
  ctx: RowContext;
  onAdd: () => void;
  addLabel: string;
  empty: "inbox" | "list" | "tag";
  headerRight?: React.ReactNode;
  /** The list's sections, shown as headings. */
  sections?: Section[];
  controls?: ColumnControls;
  onAddIn?: (section: string) => void;
}) {
  return (
    <>
      <Heading title={title} sub={sub} swatch={swatch} right={headerRight} />
      {v.open.length === 0 && !sections.length ? (
        empty === "inbox" ? (
          <Empty art={<InboxArt />} title="Inbox zero" text="Anything you add without a list lands here. Sort it into a list when you have a minute." action={<button type="button" className="nbtn solid" onClick={onAdd}>New task <span className="kbd">C</span></button>} />
        ) : empty === "list" ? (
          <Empty art={<BlankArt />} title="Nothing open here" text="Add the first task, or bring one in from the Inbox. Keep the list for what matters now." action={<button type="button" className="nbtn solid" onClick={onAdd}>Add a task <span className="kbd">Shift</span><span className="kbd">C</span></button>} />
        ) : (
          <Empty art={<BlankArt />} title="No open tasks with this tag" text="Type #tag in a task's title to tag it, and everything with that tag gathers here." />
        )
      ) : sections.length > 0 ? (
        bySection(v.open, sections).map(({ section, tasks }) => {
          const openCount = tasks.filter((t) => t.data.done === null).length;
          const doneCount = tasks.length - openCount;
          return (
            <Group
              id={"section-" + section!.id}
              key={section!.id}
              action={controls?.options(section)}
              title={section!.name || "Untitled section"}
              count={`${openCount} open${doneCount ? ` · ${doneCount} done` : ""}${minutesLeft(tasks) ? ` · ${durationLabel(minutesLeft(tasks))} left` : ""}`}
            >
              {tasks.map((t) => (
                <TaskRow key={t.id} task={t} ctx={ctx} />
              ))}
              <AddRow label={`Add to ${section!.name || "this section"}`} onClick={() => (onAddIn ? onAddIn(section!.id) : onAdd())} />
            </Group>
          );
        })
      ) : (
        <Group>
          {v.open.map((t) => (
            <TaskRow key={t.id} task={t} ctx={ctx} />
          ))}
          <AddRow label={addLabel} onClick={onAdd} />
        </Group>
      )}
      <DoneToggle tasks={v.done} ctx={ctx} label={`${v.done.length} completed`} />
    </>
  );
}

/** Phones: the Lists tab, every list with its count, and all tags. */
export function ListsScreen({
  lists,
  counts,
  tags,
  tagCounts,
  onOpen,
  onAddList,
  onOpenTag,
}: {
  lists: Entry<List>[];
  counts: Map<string, number>;
  tags: string[];
  tagCounts: Map<string, number>;
  onOpen: (id: string) => void;
  onAddList: (name: string) => void;
  onOpenTag: (name: string) => void;
}) {
  const [name, setName] = useState("");
  return (
    <>
      <Heading title="Lists" sub="Open a list to switch between List and Board." />
      <div className="task-card">
        {lists.map((l) => (
          <button key={l.id} type="button" onClick={() => onOpen(l.id)} className="task-row w-full text-left text-[15px]">
            <Swatch pattern={PATTERNS[l.data.pattern % PATTERNS.length]} size={18} />
            <span className="min-w-0 flex-1 truncate">{l.data.name || "Untitled list"}</span>
            <span className="text-[13px] text-muted">{l.data.layout === "board" ? "Board" : "List"} · {counts.get(l.id) ?? 0}</span>
            <Chevron />
          </button>
        ))}
        <form
          className="task-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) onAddList(name.trim());
            setName("");
          }}
        >
          <Plus />
          <input aria-label="New list" value={name} onChange={(e) => setName(e.target.value)} placeholder="New list" enterKeyHint="done" className="min-w-0 flex-1 bg-transparent py-3 text-base outline-none" />
          <button type="submit" className="nbtn solid disabled:opacity-40" disabled={!name.trim()}>Create</button>
        </form>
      </div>
      {tags.length > 0 && (
        <>
          <h2 className="mb-2 flex items-center gap-2 text-[13px] font-semibold max-md:mb-0 max-md:border-b max-md:border-hair max-md:px-4 max-md:pb-1.5 max-md:pt-3.5 max-md:font-mono max-md:text-[12px] max-md:font-normal max-md:text-muted">
            Tags
          </h2>
          <div className="task-card">
            {tags.map((t) => (
              <button key={t} type="button" onClick={() => onOpenTag(t)} className="task-row w-full text-left text-[15px]">
                <span aria-hidden className="w-3.5 flex-none text-center font-mono text-[13px] font-semibold">
                  #
                </span>
                <span className="min-w-0 flex-1 truncate">{t}</span>
                <span className="font-mono text-[12px] text-muted">{tagCounts.get(t) ?? ""}</span>
                <Chevron />
              </button>
            ))}
          </div>
        </>
      )}
    </>
  );
}
