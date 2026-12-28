import { useState } from "react";
import { Logo } from "../ui";
import { AppMenuButton } from "../AppRail";
import { Collapse, Gear, Plus, Swatch, ViewIcon } from "./pixels";
import type { SaveState } from "./store";
import { PATTERNS, type Entry, type List } from "./types";
import { sameView, type Counts, type View } from "./views";


function Item({ active, onClick, children, count }: { active: boolean; onClick: () => void; children: React.ReactNode; count?: number | string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className="suite-nav-item flex w-full items-center gap-2.5 px-2.5 py-[7px] text-left text-[14px]"
    >
      {children}
      {count ? <span className="font-mono text-[11.5px] font-normal text-muted">{count}</span> : null}
    </button>
  );
}

export function Sidebar({
  view,
  go,
  lists,
  tags,
  counts,
  save,
  onAddList,
  onSettings,
  onCollapse,
}: {
  view: View;
  go: (v: View) => void;
  lists: Entry<List>[];
  tags: string[];
  counts: Counts;
  save: SaveState;
  onAddList: (name: string) => void;
  onSettings: () => void;
  onCollapse?: () => void;
}) {
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const views = [
    { kind: "inbox", label: "Inbox", count: counts.inbox },
    { kind: "today", label: "Today", count: counts.today },
    { kind: "upcoming", label: "Upcoming" },
    { kind: "calendar", label: "Calendar" },
    { kind: "logbook", label: "Logbook" },
  ] as const;

  const commit = () => {
    const n = name.trim();
    if (n) onAddList(n);
    setName("");
    setNaming(false);
  };

  return (
    <nav aria-label="Views and lists" className="flex h-full w-full flex-col border-r border-hair bg-side text-[14px]">
      <div className="task-sidebar-header flex flex-none items-center gap-2.5 border-b border-hair pl-4 pr-2">
        <AppMenuButton />
        <Logo />
        {onCollapse && (
          <button type="button" aria-label="Collapse sidebar" onClick={onCollapse} className="ml-auto grid size-7 place-items-center text-muted hover:text-ink">
            <Collapse />
          </button>
        )}
      </div>
      <div className="flex flex-col gap-px px-2 pt-1">
        {views.map((v) => (
          <Item key={v.kind} active={sameView(view, { kind: v.kind })} onClick={() => go({ kind: v.kind })} count={"count" in v ? v.count : undefined}>
            <ViewIcon name={v.kind} />
            <span className="flex-1">{v.label}</span>
          </Item>
        ))}
      </div>

      <div className="flex items-center justify-between px-[18px] pb-1.5 pt-[18px]">
        <span className="text-[12px] font-semibold tracking-[.02em] text-muted">Lists</span>
        <button type="button" aria-label="New list" onClick={() => setNaming(true)} className="grid size-6 place-items-center hover:bg-hair">
          <Plus />
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-px overflow-y-auto px-2 pb-3">
        {lists.map((l) => (
          <Item key={l.id} active={sameView(view, { kind: "list", id: l.id })} onClick={() => go({ kind: "list", id: l.id })} count={counts.lists.get(l.id)}>
            <Swatch pattern={PATTERNS[l.data.pattern % PATTERNS.length]} />
            <span className="min-w-0 flex-1 truncate">{l.data.name || "Untitled list"}</span>
          </Item>
        ))}
        {naming ? (
          <div className="flex items-center gap-2.5 px-2.5 py-[5px]">
            <Swatch pattern={PATTERNS[lists.length % PATTERNS.length]} />
            <input
              autoFocus
              aria-label="List name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === "Enter") commit();
                if (e.key === "Escape") (setName(""), setNaming(false));
              }}
              placeholder="List name"
              className="min-w-0 flex-1 border-b border-ink bg-transparent py-0.5 outline-none"
            />
          </div>
        ) : lists.length === 0 ? (
          <button type="button" onClick={() => setNaming(true)} className="px-2.5 py-[7px] text-left font-mono text-[12px] text-muted underline decoration-hair decoration-2 underline-offset-4 hover:text-ink">
            Make your first list
          </button>
        ) : null}

        {tags.length > 0 && (
          <>
            <div className="flex items-center justify-between px-2.5 pb-1.5 pt-[18px]">
              <span className="text-[12px] font-semibold tracking-[.02em] text-muted">Tags</span>
              <span className="font-mono text-[11px] text-muted">type # to add</span>
            </div>
            {tags.map((t) => (
              <Item key={t} active={sameView(view, { kind: "tag", name: t })} onClick={() => go({ kind: "tag", name: t })} count={counts.tags.get(t)}>
                <span aria-hidden className="w-3.5 flex-none text-center font-mono text-[13px] font-semibold">
                  #
                </span>
                <span className="min-w-0 flex-1 truncate">{t}</span>
              </Item>
            ))}
          </>
        )}
      </div>

      <div className="flex flex-col safe-bottom">
        <button type="button" onClick={onSettings} className="suite-settings-entry">
          <Gear />
          <span>Settings</span>
        </button>
        <SyncLine save={save} />
      </div>
    </nav>
  );
}

export function SyncLine({ save }: { save: SaveState }) {
  const text = save.kind === "saved" ? "Synced" : save.kind === "saving" ? "Saving" : save.kind === "offline" ? "Offline, will retry" : save.message;
  return (
    <div role="status" className="flex items-center gap-2 px-1.5 font-mono text-[11.5px] text-muted">
      <span aria-hidden className={`size-[7px] flex-none ${save.kind === "saved" ? "bg-ink" : save.kind === "saving" ? "dither-50 bg-transparent text-ink" : "border border-ink"}`} />
      <span className="min-w-0 truncate" title={text}>
        {text} · encrypted
      </span>
    </div>
  );
}
