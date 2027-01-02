import type { Me } from "../api";
import { formatBytes } from "../format";
import { Icon } from "../icons";
import { type SaveState } from "../journal/store";
import { setTheme, THEMES, type ThemeId } from "../theme";
import { Dither, ToolButton } from "../ui";
import { SAVE_LABEL } from "./deskLabels";

export function StatusBar({
  me,
  save,
  words,
  days,
  theme,
  onPlan,
  onRecovery,
  onLogout,
}: {
  me: Me;
  save: SaveState;
  words: number | null;
  days: number | null;
  theme: ThemeId;
  onPlan: () => void;
  onRecovery: () => void;
  onLogout: () => void;
}) {
  const { plan } = me;
  const saveText =
    save.kind === "error"
      ? save.message
      : save.kind === "waiting"
        ? `Waiting to save ${save.pending} ${save.pending === 1 ? "item" : "items"}…`
        : SAVE_LABEL[save.kind];
  return (
    <footer data-editor={words !== null} data-save={save.kind} data-recovery={me.user.recovery_key_set} className="flex h-[calc(2rem+env(safe-area-inset-bottom))] shrink-0 items-stretch overflow-hidden border-t border-hair bg-side pb-[env(safe-area-inset-bottom)] font-mono text-[12px] whitespace-nowrap">
      <span role="status" aria-live="polite" title={saveText} className="flex w-10 shrink-0 items-center justify-center bg-ink text-paper">
        <span key={save.kind} className="save-icon-pop flex items-center justify-center">
          {save.kind === "saving" || save.kind === "waiting" ? <Dither className="size-4 [--px:2px]" /> : <Icon name={save.kind === "saved" ? "check" : "alert"} />}
        </span>
      </span>
      <span className={`flex min-w-0 items-center truncate px-2.5 ${save.kind === "saved" ? "text-muted max-sm:hidden" : ""}`}>{saveText}</span>
      {words !== null && (
        <span className="flex items-center gap-4 px-2.5 text-muted">
          <span>
            {words.toLocaleString()} {words === 1 ? "word" : "words"}
          </span>
          {days !== null && days > 0 && (
            <span className="max-sm:hidden">
              {days} {days === 1 ? "day" : "days"} written
            </span>
          )}
        </span>
      )}
      <span className="min-w-0 flex-1" />
      {!me.user.recovery_key_set && (
        <button
          type="button"
          onClick={onRecovery}
          title="If you forget your password, your journals are lost without a recovery key."
          className="flex items-center gap-2 bg-ink px-2.5 text-paper"
        >
          <Icon name="key" />
          <span className="max-sm:sr-only">No recovery key</span>
        </button>
      )}
      <button
        type="button"
        onClick={onPlan}
        title={`${plan.name} plan. Open plan and storage.`}
        className="flex items-center gap-2 px-2.5 text-muted hover:bg-hair/60 hover:text-ink"
      >
        <Icon name="disk" />
        {formatBytes(plan.storage_used_bytes)} of {formatBytes(plan.storage_limit_bytes)}
      </button>
      <select
        aria-label="Theme"
        title="Theme"
        value={theme}
        onChange={(e) => setTheme(e.target.value as ThemeId)}
        className="cursor-pointer border-0 bg-transparent px-1.5 text-muted hover:bg-hair/60 hover:text-ink max-sm:hidden"
      >
        {THEMES.map((t) => (
          <option key={t.id} value={t.id}>
            {`Theme: ${t.label}`}
          </option>
        ))}
      </select>
      <button
        type="button"
        onClick={onLogout}
        title={`Log out ${me.user.email}`}
        aria-label="Log out"
        className="flex w-9 shrink-0 items-center justify-center text-muted hover:bg-hair/60 hover:text-ink"
      >
        <Icon name="logout" />
      </button>
    </footer>
  );
}

export function Empty({ onDaily, onOwn }: { onDaily: () => void; onOwn: () => void }) {
  return (
    <section className="journal-welcome relative flex min-h-[520px] w-full flex-1 items-center justify-center overflow-hidden px-6 py-12 text-muted">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-80 [background-image:radial-gradient(var(--color-hair)_1px,transparent_1.2px)] [background-size:16px_16px] [mask-image:radial-gradient(ellipse_at_center,black,transparent_74%)]"
      />
      <div className="relative flex w-full max-w-[560px] flex-col items-center text-center">
        <span className="welcome-symbol" aria-hidden="true">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 6c-3-2-6-2-9-1v13c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1zM12 6v13"/>
          </svg>
        </span>
        <p className="mb-2.5 font-mono text-[11px] uppercase tracking-[0.16em] text-muted">Journal · your first pages</p>
        <h2 className="text-[28px] font-semibold leading-[1.1] tracking-[-0.035em] text-ink max-md:text-[24px]">Start with one journal.</h2>
        <p className="mt-3 max-w-[390px] text-[14.5px] leading-[1.65] text-muted">
          A Daily gives you one fresh page every day, whatever happened. Or make your own and shape it how you like.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2.5">
          <ToolButton primary onClick={onDaily} className="h-10 px-4">
            Start a Daily journal
          </ToolButton>
          <ToolButton onClick={onOwn} className="h-10 px-4">
            Make my own
          </ToolButton>
        </div>
      </div>
    </section>
  );
}
