import { useState } from "react";
import { MOODS, type CustomMood } from "../journal/types";


export /** One-tap mood for the day, with optional custom moods kept in settings. */
function MoodRow({
  mood,
  custom,
  editable,
  onPick,
  onAddCustom,
  onRemoveCustom,
}: {
  mood?: string;
  custom: CustomMood[];
  editable: boolean;
  onPick: (mood?: string) => void;
  onAddCustom: (m: CustomMood) => void;
  onRemoveCustom: (id: string) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [color, setColor] = useState<string>(MOODS[0].color);
  const all = [...MOODS, ...custom];
  const current = all.find((m) => m.id === mood);
  if (!editable) {
    return current ? (
      <p className="mb-1 flex items-center gap-2 text-[12.5px] text-muted">
        <span className="inline-block size-2.5 border border-ink" style={{ background: current.color }} />
        Felt {current.label.toLowerCase()}
      </p>
    ) : null;
  }
  return (
    <div className="mb-2 flex flex-wrap items-center gap-1.5" role="group" aria-label="Mood for this day">
      {!open && (
        <span className="flex items-center gap-2 md:hidden">
          {current ? (
            <span className="mood-chip" style={{ ["--mood" as string]: current.color }}>
              <span aria-hidden className="inline-block size-2 border border-ink" style={{ background: current.color }} />
              {current.label}
            </span>
          ) : null}
          <button type="button" className="mood-chip border-dashed" aria-expanded={false} onClick={() => setOpen(true)}>
            {current ? "Change mood" : "Add mood"}
          </button>
        </span>
      )}
      <div className={`${open ? "flex" : "hidden md:flex"} w-full flex-wrap items-center gap-1.5 md:w-auto`}>
      <span className="mr-1 hidden font-mono text-[11px] text-muted md:inline">Mood</span>
      {all.map((m) => {
        const on = mood === m.id;
        return (
          <span key={m.id} className="inline-flex">
            <button
              type="button"
              className="mood-chip"
              aria-pressed={on}
              style={{ ["--mood" as string]: m.color }}
              title={`${m.label}${on ? " · tap to clear" : ""}`}
              onClick={() => onPick(on ? undefined : m.id)}
            >
              <span aria-hidden className="inline-block size-2 border border-ink" style={{ background: m.color }} />
              {m.label}
            </button>
            {on && !MOODS.some((x) => x.id === m.id) && (
              <button type="button" aria-label={`Remove custom mood ${m.label}`} title="Remove this custom mood" className="mood-chip !px-1.5" onClick={() => { onRemoveCustom(m.id); onPick(undefined); }}>
                ×
              </button>
            )}
          </span>
        );
      })}
      {adding ? (
        <span className="flex flex-wrap items-center gap-1.5">
          <input
            autoFocus
            aria-label="Custom mood name"
            placeholder="Name…"
            maxLength={18}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            className="h-7 w-24 border border-ink bg-paper px-1.5 text-[12px] outline-none"
            onKeyDown={(e) => {
              if (e.key === "Escape") setAdding(false);
              if (e.key === "Enter" && label.trim()) {
                const m = { id: "m-" + crypto.randomUUID().slice(0, 8), label: label.trim(), color };
                onAddCustom(m);
                onPick(m.id);
                setLabel("");
                setAdding(false);
              }
            }}
          />
          {MOODS.map((m) => (
            <button
              key={m.color}
              type="button"
              aria-label={`Colour ${m.color}`}
              onClick={() => setColor(m.color)}
              className={`size-6 border ${color === m.color ? "border-ink outline-2 -outline-offset-4 outline-ink" : "border-ink/40"}`}
              style={{ background: m.color }}
            />
          ))}
          <button
            type="button"
            className="h-7 border border-ink px-2 text-[12px]"
            disabled={!label.trim()}
            onClick={() => {
              const m = { id: "m-" + crypto.randomUUID().slice(0, 8), label: label.trim(), color };
              onAddCustom(m);
              onPick(m.id);
              setLabel("");
              setAdding(false);
            }}
          >
            Add
          </button>
        </span>
      ) : (
        <button type="button" className="mood-chip border-dashed" title="Add your own mood" onClick={() => setAdding(true)}>
          + Custom
        </button>
      )}
      {open && (
        <button type="button" className="mood-chip border-dashed md:hidden" onClick={() => { setOpen(false); setAdding(false); }}>
          Done
        </button>
      )}
      </div>
    </div>
  );
}

export /** A small plant grows as a journaling milestone is reached. */
function MilestonePlant() {
  return (
    <svg className="journal-milestone-plant" width="32" height="36" viewBox="0 0 32 36" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path className="plant-stem" d="M16 32V14" />
      <path className="plant-leaf plant-leaf-left" d="M16 24C6 24 4 18 4 13c7 0 12 3 12 11Z" />
      <path className="plant-leaf plant-leaf-right" d="M16 18c0-8 5-12 12-13 0 7-4 13-12 13Z" />
      <path d="M8 33h16" />
    </svg>
  );
}
