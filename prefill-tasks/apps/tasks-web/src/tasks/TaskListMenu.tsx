import { useState } from "react";
import { Menu } from "./pixels";
import { type ShowDone } from "./types";
import { SHOW_DONE } from "./taskAppConstants";

export function ListMenu({
  name,
  onRename,
  onDelete,
  onDuplicate,
  onIcon,
  showCompleted,
  onShowCompleted,
}: {
  name: string;
  onRename: (name: string) => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onIcon: () => void;
  showCompleted: ShowDone;
  onShowCompleted: (show: ShowDone) => void;
}) {
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [value, setValue] = useState(name);
  const [confirm, setConfirm] = useState(false);
  if (renaming) {
    const done = () => {
      if (value.trim() && value.trim() !== name) onRename(value.trim());
      setRenaming(false);
      setOpen(false);
    };
    return (
      <input
        autoFocus
        aria-label="List name"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={done}
        onKeyDown={(e) => {
          if (e.key === "Enter") done();
          if (e.key === "Escape") (setValue(name), setRenaming(false));
        }}
        className="h-9 border-b border-ink bg-transparent text-[15px] outline-none"
      />
    );
  }
  return (
    <div className="relative">
      <button type="button" aria-label="List options" aria-expanded={open} onClick={() => (setOpen((v) => !v), setConfirm(false))} className="grid size-9 place-items-center hover:bg-hair">
        <Menu />
      </button>
      {open && (
        <div role="menu" className="hard-shadow-sm absolute right-0 top-10 z-20 w-64 max-h-[65dvh] overflow-y-auto border border-ink bg-card py-1 text-[14px]">
          <div className="border-b border-hair px-3.5 pb-2.5 pt-1.5">
            <div className="mb-1.5 font-mono text-[11px] text-muted">Show completed</div>
            <div className="grid grid-cols-2 gap-1">
              {SHOW_DONE.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={showCompleted === value}
                  onClick={() => {
                    onShowCompleted(value);
                    setOpen(false);
                  }}
                  className={`h-8 border border-ink px-2 font-mono text-[12px] ${showCompleted === value ? "bg-ink text-paper" : "bg-card hover:bg-paper"}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <button type="button" role="menuitem" onClick={() => (setOpen(false), onIcon())} className="block w-full px-3.5 py-2 text-left hover:bg-paper">
            Change icon
          </button>
          <button type="button" role="menuitem" onClick={() => (setValue(name), setRenaming(true))} className="block w-full px-3.5 py-2 text-left hover:bg-paper">
            Rename list
          </button>
          <button type="button" role="menuitem" onClick={() => (setOpen(false), onDuplicate())} className="block w-full px-3.5 py-2 text-left hover:bg-paper">
            Duplicate list
          </button>
          {confirm ? (
            <button type="button" role="menuitem" onClick={onDelete} className="block w-full bg-ink px-3.5 py-2 text-left text-paper">
              Delete list, tasks go to Inbox
            </button>
          ) : (
            <button type="button" role="menuitem" onClick={() => setConfirm(true)} className="block w-full px-3.5 py-2 text-left hover:bg-paper">
              Delete list…
            </button>
          )}
        </div>
      )}
    </div>
  );
}
