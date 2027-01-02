import { address, type Selection } from "./viz";

export function VizHeader({ sel, suggested, onClose, hideSuggestedAddress }: {
  sel: Selection;
  suggested?: boolean;
  hideSuggestedAddress?: boolean;
  onClose: () => void;
}) {
  return (
    <div className="viz-head">
      <div className="min-w-0">
        <div>
          <strong className="text-[14px]">Visualize</strong>
          {(!hideSuggestedAddress || !suggested) && <span className="ml-2 font-mono text-[11.5px] text-muted">{address(sel)}</span>}
        </div>
        {suggested && <span className="font-mono text-[10.5px] text-muted">Suggested from the data around your cursor</span>}
      </div>
      <button type="button" aria-label="Close Visualize" onClick={onClose} className="size-8 text-lg">×</button>
    </div>
  );
}
