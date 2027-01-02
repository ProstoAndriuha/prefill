import { AppMenuButton } from "../AppRail";
import { Back, Close, Menu, Swatch, Tick } from "./pixels";
import { PATTERNS } from "./types";
import { CompletionBurst } from "./Celebration";
import type { DetailModel } from "./useDetailController";
import { Grow } from "./useDetailController";
export function TaskDetailHeading({ c }: { c: DetailModel }) {
  const {
    phone,
    onEdit,
    onToggle,
    onDelete,
    onDuplicate,
    onClose,
    onFocusMode,
    t,
    done,
    menu,
    setMenu,
    celebrate,
    setCelebrate,
    titleRef,
    list,
    stop,
  } = c;
  return (
<><div className={`flex items-center gap-2 ${phone ? "safe-top px-2 pt-2" : "border-b border-hair px-4 py-2.5"}`}>
        <AppMenuButton />
        {phone ? (
          <button type="button" onClick={onClose} className="flex h-11 items-center gap-1.5 px-2 text-[15px]">
            <Back /> {list ? list.data.name : "Inbox"}
          </button>
        ) : (
          <span className="flex items-center gap-2 font-mono text-[12px] text-muted">
            {list && <Swatch pattern={PATTERNS[list.data.pattern % PATTERNS.length]} size={10} />}
            {list ? list.data.name || "Untitled list" : "Inbox"}
          </span>
        )}
        {onFocusMode && (
          <button type="button" onClick={onFocusMode} className="ml-auto flex h-8 items-center gap-1.5 border border-ink px-2.5 text-[13px] font-medium hover:bg-hair max-md:ml-auto max-md:h-10" title="Focus mode: just this task, a timer and its subtasks">
            <svg width="12" height="12" viewBox="0 0 10 10" shapeRendering="crispEdges" aria-hidden>
              <path d="M0 0h4v1H0zM0 0h1v4H0zM6 0h4v1H6zM9 0h1v4H9zM0 6h1v4H0zM0 9h4v1H0zM9 6h1v4H9zM6 9h4v1H6zM4 4h2v2H4z" fill="currentColor" />
            </svg>
            Focus
          </button>
        )}
        <span className={onFocusMode ? "relative" : "relative ml-auto"}>
          <button type="button" aria-label="More actions" aria-expanded={menu} onClick={() => setMenu((m) => !m)} className="grid size-9 place-items-center max-md:size-11">
            <Menu />
          </button>
          {menu && (
            <div role="menu" className="absolute right-0 top-full z-10 w-44 border border-ink bg-card py-1 shadow-[3px_3px_0_var(--color-ink)]" onMouseLeave={() => setMenu(false)}>
              <button type="button" role="menuitem" className="block w-full px-3 py-2 text-left text-[14px] hover:bg-paper" onClick={() => (setMenu(false), onDuplicate())}>
                Duplicate
              </button>
              <button type="button" role="menuitem" className="flex w-full items-center justify-between px-3 py-2 text-left text-[14px] hover:bg-paper" onClick={() => (setMenu(false), onDelete())}>
                Delete <span className="kbd">Del</span>
              </button>
            </div>
          )}
        </span>
        {!phone && (
          <button type="button" aria-label="Close detail" onClick={onClose} className="grid size-9 place-items-center">
            <Close />
          </button>
        )}
      </div>

      <div className="flex items-start gap-2 px-4 pb-3 pt-4 max-md:pl-2">
        <span className="relative mt-0.5 flex flex-none items-center justify-center">
          <button
            type="button"
            className="cb"
            aria-pressed={done}
            aria-label={done ? "Mark not done" : "Complete this task"}
            onClick={() => {
              if (!done) setCelebrate((n) => n + 1);
              onToggle();
            }}
          >
            {done && <Tick />}
          </button>
          {celebrate > 0 && <CompletionBurst key={celebrate} variant="detail" />}
        </span>
        <Grow
          inputRef={titleRef}
          aria-label="Title"
          value={t.title}
          onChange={(e) => onEdit({ title: e.target.value.replace(/\n/g, " ") })}
          onKeyDown={(e) => {
            stop(e);
            if (e.key === "Enter") e.preventDefault();
          }}
          placeholder="Untitled"
          className={`min-w-0 flex-1 resize-none bg-transparent text-[20px] font-semibold leading-[1.3] tracking-[-0.01em] outline-none max-md:text-[24px] ${done ? "text-muted line-through decoration-2" : ""}`}
        />
      </div></>
  );
}
