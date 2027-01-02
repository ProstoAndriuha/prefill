import { DeskRail } from "./DeskRail";
import { DeskDialogs } from "./DeskDialogs";
import type { DeskModel } from "./useDeskController";

export function DeskView({ c }: { c: DeskModel }) {
  const {

  } = c;
  return (
<div className="app-rail-offset enter-fade flex h-dvh flex-col pr-[env(safe-area-inset-right)]">
      <DeskRail c={c} />

      <DeskDialogs c={c} />
    </div>
  );
}
