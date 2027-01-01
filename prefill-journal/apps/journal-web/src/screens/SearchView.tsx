import { JournalSearchControls } from "./JournalSearchControls";
import { JournalSearchFilters } from "./JournalSearchFilters";
import { JournalSearchResults } from "./JournalSearchResults";
import type { SearchModel } from "./useSearchController";

export function SearchView({ c }: { c: SearchModel }) {
  const {
    onClose,
    dialog,
  } = c;
  return (
<dialog
      onMouseDown={(e) => {
        const box = e.currentTarget.getBoundingClientRect();
        if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) onClose();
      }}
      ref={dialog}
      tabIndex={-1}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      aria-modal="true"
      aria-label="Search journals"
      className="m-auto flex h-dvh max-h-none w-full max-w-none flex-col bg-paper text-ink backdrop:bg-ink/30 md:h-auto md:max-h-[70vh] md:max-w-[620px] md:border md:border-ink md:shadow-[4px_4px_0_var(--color-ink)]"
    >
      <JournalSearchControls c={c} />
      <JournalSearchFilters c={c} />
      <JournalSearchResults c={c} />
    </dialog>
  );
}
