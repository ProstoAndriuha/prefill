import { type ReactNode } from "react";
import { seg } from "./taskSettingsValues";

export function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="scroll-mt-6 border border-ink bg-card">
      <h2 id={`${id}-h`} className="border-b border-hair px-[18px] py-3.5 text-[15px] font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

export function Row({ title, hint, children }: { title: string; hint?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-3 border-b border-row px-[18px] py-3.5 last:border-b-0">
      <div className="min-w-0 flex-[1_1_260px]">
        <b className="block text-[14px] font-medium">{title}</b>
        {hint && <span className="mt-[3px] block font-mono text-[12px] text-muted">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

export function Switch({ on, label, onChange, disabled }: { on: boolean; label: string; onChange: (on: boolean) => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className="relative h-[22px] w-10 flex-none border border-ink bg-card p-0 after:absolute after:left-[3px] after:top-[3px] after:size-3.5 after:bg-ink aria-checked:bg-ink aria-checked:after:left-[21px] aria-checked:after:bg-paper disabled:opacity-50"
    />
  );
}

export function Seg<T>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className={seg}>
      {options.map(([v, text]) => (
        <button key={text} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}
