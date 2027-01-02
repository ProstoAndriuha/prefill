import { type ReactNode } from "react";


export function Section({ id, title, note, children }: { id: string; title: string; note?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-h`} className="scroll-mt-20" id={id}>
      <h2 id={`${id}-h`} className="mb-1 text-[17px] font-semibold">
        {title} {note && <span className="ml-1 font-mono text-[12px] font-normal text-muted">{note.toLowerCase()}</span>}
      </h2>
      <div className="divide-y divide-hair border-y border-hair">{children}</div>
    </section>
  );
}

export function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 py-4 @xl:flex-row @xl:items-center @xl:justify-between @xl:gap-6">
      <div className="min-w-0">
        <p className="text-[14.5px] font-medium break-words">{label}</p>
        {hint && <p className="mt-0.5 max-w-[440px] text-[13px] leading-[1.45] text-muted">{hint}</p>}
      </div>
      <div className="max-w-full @xl:max-w-[65%]">{children}</div>
    </div>
  );
}

export function Pick<T extends string | number>({ value, options, onPick }: { value: T; options: readonly (readonly [T, string])[]; onPick: (v: T) => void }) {
  return (
    <div role="group" className="flex flex-wrap gap-1.5">
      {options.map(([v, label]) => (
        <button
          key={String(v)}
          type="button"
          aria-pressed={value === v}
          onClick={() => onPick(v)}
          className={`h-8 border border-ink px-2.5 text-[13px] font-medium ${value === v ? "bg-ink text-paper" : "bg-paper hover:bg-side"}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export function Switch({ on, onChange, label }: { on: boolean; onChange: (on: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={`relative h-[24px] w-11 flex-none border border-ink p-0 ${on ? "bg-ink" : "bg-paper"}`}
    >
      <span aria-hidden className={`absolute top-[3px] size-4 ${on ? "left-[23px] bg-paper" : "left-[3px] bg-ink"}`} />
    </button>
  );
}
