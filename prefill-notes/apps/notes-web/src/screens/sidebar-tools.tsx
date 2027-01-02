import { useRef } from "react";

import { Icon, type IconName } from "../icons";

import type { useNotes } from "../notes/store";

export type Notes = ReturnType<typeof useNotes>;

export type Creating = { parent: string | null; kind: "page" | "canvas" | "folder" };

export type Drag = { kind: "page" | "folder"; id: string };

export const ROOT = "\u0000root";

export const INDENT = 14;

export const pad = (depth: number) => ({ paddingLeft: 8 + depth * INDENT });

export const quiet = "text-muted hover:text-ink";

export function IconBtn({ icon, label, onClick }: { icon: IconName; label: string; onClick: (e: React.MouseEvent<HTMLButtonElement>) => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.stopPropagation();
        onClick(e);
      }}
      className={`grid size-8 place-items-center hover:bg-hair pointer-coarse:size-10 ${quiet}`}
    >
      <Icon name={icon} />
    </button>
  );
}

export function InlineInput({ icon, depth, initial = "", label, onSubmit, onCancel }: { icon: IconName; depth: number; initial?: string; label: string; onSubmit: (name: string) => void; onCancel: () => void }) {
  const done = useRef(false);
  const finish = (name: string | null) => {
    if (done.current) return;
    done.current = true;
    if (name === null) onCancel();
    else onSubmit(name);
  };
  return (
    <li>
      <div style={pad(depth)} className="flex h-8 pointer-coarse:h-10 items-center gap-2 pr-2">
        <Icon name={icon} />
        <input
          autoFocus
          aria-label={label}
          placeholder={label}
          defaultValue={initial}
          onFocus={(e) => e.currentTarget.select()}
          onKeyDown={(e) => {
            if (e.key === "Enter") finish(e.currentTarget.value);
            else if (e.key === "Escape") finish(null);
          }}
          onBlur={(e) => finish(e.currentTarget.value)}
          className="h-6 min-w-0 flex-1 border border-ink bg-paper px-1.5 text-[13px] outline-none placeholder:text-muted"
        />
        <span className="hidden font-mono text-[10.5px] text-muted pointer-coarse:hidden">
          <span className="kbd">Enter</span> save · <span className="kbd">Esc</span> cancel
        </span>
      </div>
    </li>
  );
}
