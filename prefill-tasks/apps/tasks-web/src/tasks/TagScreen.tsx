import { useState } from "react";
import { cleanTag } from "./quick";
import { Swatch } from "./pixels";
import { TaskRow, type RowContext } from "./TaskRow";
import { PATTERNS, type Entry, type List, type Task } from "./types";
import { byList, withTag } from "./views";
import { Heading } from "./ListScreens";
import { BlankArt, Empty } from "./Empty";

/**
 * Everything tagged #name, across lists. Pick more tags to narrow it down: a task must have
 * every tag picked. Renaming or deleting a tag changes it on every task that has it.
 */
export function TagScreen({
  name,
  tasks,
  allTags,
  lists,
  ctx,
  onAdd,
  onRename,
  onDelete,
}: {
  name: string;
  tasks: Entry<Task>[];
  allTags: string[];
  lists: Entry<List>[];
  ctx: RowContext;
  onAdd: () => void;
  onRename: (to: string) => void;
  onDelete: () => void;
}) {
  const [extra, setExtra] = useState<string[]>([]);
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(name);
  const [confirm, setConfirm] = useState(false);
  const picked = [name, ...extra.filter((t) => t !== name && allTags.includes(t))];
  const v = withTag(tasks, picked, ctx.recent, ctx.today, ctx.showDone);
  const groups = byList(v.open, lists.map((l) => l.id));
  const openCount = v.open.filter((t) => t.data.done === null).length;
  const tagged = tasks.filter((t) => t.data.tags.includes(name)).length;
  const toggle = (t: string) => setExtra((x) => (x.includes(t) ? x.filter((y) => y !== t) : [...x, t]));

  const actions = renaming ? (
    <form
      className="flex items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const to = cleanTag(draft);
        if (to && to !== name) onRename(to);
        setRenaming(false);
      }}
    >
      <span className="font-mono text-[13px]">#</span>
      <input autoFocus aria-label="New tag name" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setRenaming(false)} className="h-9 w-40 border border-ink bg-card px-2 font-mono text-[13px] outline-none" />
      <button type="submit" className="nbtn solid">
        Rename
      </button>
    </form>
  ) : confirm ? (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-[13px]">{`Take #${name} off ${tagged === 1 ? "1 task" : `${tagged} tasks`}?`}</span>
      <button type="button" className="nbtn" onClick={() => setConfirm(false)}>
        Keep
      </button>
      <button type="button" className="nbtn solid" onClick={onDelete}>
        Delete tag
      </button>
    </div>
  ) : (
    <div className="flex gap-2">
      <button type="button" className="nbtn solid" onClick={onAdd}>
        Add a task
      </button>
      <button type="button" className="nbtn" onClick={() => (setDraft(name), setRenaming(true))}>
        Rename
      </button>
      <button type="button" className="nbtn" onClick={() => setConfirm(true)}>
        Delete tag
      </button>
    </div>
  );

  return (
    <>
      <Heading title={`#${picked.join(" + #")}`} sub={`${openCount} open across ${groups.length === 1 ? "1 list" : `${groups.length} lists`}`} right={actions} />
      {allTags.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 max-md:px-4">
          <span className="font-mono text-[12px] text-muted">Show tasks tagged</span>
          {allTags.map((t) => (
            <button key={t} type="button" className="chip font-mono text-[12.5px]" aria-pressed={picked.includes(t)} disabled={t === name} onClick={() => toggle(t)}>
              {`#${t}`}
            </button>
          ))}
          <span className="font-mono text-[12px] text-muted">{picked.length > 1 ? "Tasks must have every tag picked" : "Pick more tags to narrow down"}</span>
        </div>
      )}
      {groups.map((g) => {
        const list = lists.find((l) => l.id === g.list);
        return (
          <section key={g.list || "inbox"}>
            <h2 className="mb-2 flex items-center gap-2 text-[13px] font-semibold max-md:mb-0 max-md:border-b max-md:border-hair max-md:px-4 max-md:pb-1.5 max-md:pt-3.5">
              {list ? <Swatch pattern={PATTERNS[list.data.pattern % PATTERNS.length]} /> : null}
              {list ? list.data.name || "Untitled list" : "Inbox"}
              <span className="font-mono font-normal text-muted">{g.tasks.length}</span>
            </h2>
            <div className="task-card">
              {g.tasks.map((t) => (
                <TaskRow key={t.id} task={t} ctx={{ ...ctx, hideList: true }} />
              ))}
            </div>
          </section>
        );
      })}
      {v.open.length === 0 && (
        <Empty
          art={<BlankArt />}
          title={picked.length > 1 ? "No task has all these tags." : "Nothing open with this tag."}
          text={picked.length > 1 ? "Try removing a tag to widen the search, or add another tag to a task." : "Type #tag in a task's title to tag it, and everything with that tag gathers here."}
        />
      )}
    </>
  );
}
