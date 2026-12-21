import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { COVER_LABEL, PAPER_LABEL, countHint } from "../journal/look";
import { COVERS, PAGE_COUNTS, PAPERS, type Journal, type PageCount } from "../journal/types";
import { Kbd, ToolButton } from "../ui";

export type JournalPick = Pick<Journal, "name" | "cover" | "size" | "paper" | "pages" | "band" | "ribbon" | "prompts" | "colour">;

/**
 * Make a journal, or change one you have: a name, and a few choices. Esc goes back.
 */
export function JournalForm({
  start,
  editing = false,
  used = 0,
  onSave,
  onCancel,
  onDelete,
}: {
  start: JournalPick;
  editing?: boolean;
  /** Pages already written, so a journal can't be made smaller than what is in it. */
  used?: number;
  onSave: (pick: JournalPick) => void;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const [j, setJ] = useState<JournalPick>(start);
  const [confirming, setConfirming] = useState(false);
  const set = (patch: Partial<JournalPick>) => setJ((x) => ({ ...x, ...patch }));
  const nameId = useId();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && onCancel();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onCancel]);

  const name = j.name.trim();

  function submit(e: FormEvent) {
    e.preventDefault();
    if (name) onSave({ ...j, name });
  }

  return (
    <form onSubmit={submit} aria-labelledby="nj-h" className="mx-auto flex w-full max-w-[560px] flex-col gap-6 px-5 py-10 max-md:gap-4 max-md:px-3 max-md:py-4">
        <div className="flex items-center justify-between">
          <h1 id="nj-h" className="text-[26px] font-semibold tracking-[-0.02em]">
            {editing ? "Journal details" : "New journal"}
          </h1>
          <ToolButton type="button" onClick={onCancel} className="h-[30px] text-[12.5px]">
            Cancel <Kbd>Esc</Kbd>
          </ToolButton>
        </div>

        <label htmlFor={nameId} className="flex flex-col gap-2 text-[13px] font-semibold">
          Name
          <input
            id={nameId}
            value={j.name}
            onChange={(e) => set({ name: e.target.value })}
            maxLength={40}
            autoFocus={!editing}
            placeholder="Daily"
            className="h-9 border border-hair bg-paper px-2.5 focus:border-ink text-[14px] max-md:text-base max-md:h-11 font-normal outline-none placeholder:text-muted/70"
          />
        </label>

        <Choice legend="Cover">
          <div className="grid grid-cols-5 gap-2 max-sm:gap-1">
            {COVERS.map((c) => (
              <button type="button" key={c} className="opt" aria-pressed={j.cover === c} onClick={() => set({ cover: c })}>
                <span aria-hidden className={`block h-[58px] w-[44px] max-w-full border border-ink cover-${c}`} />
                {COVER_LABEL[c]}
              </button>
            ))}
          </div>
        </Choice>

        <Choice legend="Paper">
          <div className="grid grid-cols-4 gap-2">
            {PAPERS.map((p) => (
              <button type="button" key={p} className="opt" aria-pressed={j.paper === p} onClick={() => set({ paper: p })}>
                <span aria-hidden className={`block h-10 w-[60px] max-w-full border border-ink paper-${p}`} />
                {PAPER_LABEL[p]}
              </button>
            ))}
          </div>
        </Choice>

        <Choice legend="Pages">
          <div className="seg self-start" role="group" aria-label="Pages">
            {PAGE_COUNTS.map((n: PageCount) => (
              <button type="button" key={n} aria-pressed={j.pages === n} disabled={n !== 0 && n < used} onClick={() => set({ pages: n })}>
                {n ? n : "Endless"}
              </button>
            ))}
          </div>
          <p className="text-[12.5px] leading-[1.5] text-muted">
            {countHint(j.pages)}
            {editing && used > 0 && ` ${used} ${used === 1 ? "page is" : "pages are"} already written, so it can't be smaller than that.`}
          </p>
        </Choice>

        <Choice legend="Extras">
          <div className="flex flex-wrap gap-2">
            <Toggle on={j.prompts} onClick={() => set({ prompts: !j.prompts })}>
              Daily prompts
            </Toggle>
            <Toggle on={j.colour} onClick={() => set({ colour: !j.colour })}>
              Colour photos
            </Toggle>
          </div>
        </Choice>

        <div className="flex flex-col gap-4 pt-2">
          <ToolButton primary type="submit" disabled={!name} className="h-10 self-start px-6">
            {editing ? "Save changes" : "Create journal"}
          </ToolButton>
          {editing && onDelete && !confirming && (
            <button type="button" onClick={() => setConfirming(true)} className="self-start text-[13px] underline decoration-hair decoration-2 underline-offset-4 hover:decoration-ink">
              Delete this journal
            </button>
          )}
          {editing && onDelete && confirming && (
            <div role="alert" className="flex flex-col gap-3 border border-ink bg-side px-3.5 py-3 text-[13px] leading-[1.5]">
              <p>
                Delete <strong>{start.name || "this journal"}</strong>
                {used > 0 ? ` and its ${used} ${used === 1 ? "page" : "pages"}` : ""} and move them to Trash? You can restore them later.
              </p>
              <div className="flex gap-2">
                <ToolButton primary type="button" onClick={onDelete}>
                  Move to trash
                </ToolButton>
                <ToolButton type="button" onClick={() => setConfirming(false)}>
                  Keep it
                </ToolButton>
              </div>
            </div>
          )}
        </div>
    </form>
  );
}

function Choice({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="flex flex-col gap-2.5">
      <legend className="mb-2.5 text-[13px] font-semibold">{legend}</legend>
      {children}
    </fieldset>
  );
}

function Toggle({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className="opt flex-row" aria-pressed={on} onClick={onClick}>
      {children}
    </button>
  );
}
