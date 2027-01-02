import { type Token } from "./sentence";


export function highlight(text: string, tokens: Token[]) {
  const out: React.ReactNode[] = [];
  let at = 0;
  for (const t of tokens) {
    if (t.start > at) out.push(text.slice(at, t.start));
    out.push(
      <mark key={t.start} className="bg-[color-mix(in_srgb,var(--color-ink)_10%,transparent)] text-ink shadow-[inset_0_-2px_0_var(--color-ink)]">
        {text.slice(t.start, t.end)}
      </mark>,
    );
    at = t.end;
  }
  out.push(text.slice(at) || "\u200b");
  return out;
}

export function Property({ name, value, onEdit, onClear }: { name: string; value: string | null; onEdit: () => void; onClear: () => void }) {
  return (
    <span className="inline-flex min-w-0 max-w-full">
      <button className="chip min-w-0" aria-label={name} aria-description={value ?? undefined} aria-pressed={!!value} onClick={onEdit}>
        <span className="truncate">{value ?? (name === "Date and time" ? "Date" : name)}</span>
      </button>
      {value && (
        <button
          className="w-7 shrink-0 border-l border-paper/40 bg-ink text-paper hover:opacity-80 max-md:w-9"
          aria-label={name === "Date and time" ? "Clear date, time, repeat and reminder" : "Clear " + name.toLowerCase()}
          onClick={onClear}
        >
          ×
        </button>
      )}
    </span>
  );
}
