import { type ReactNode } from "react";

import type { HomeProps } from "./useHomePreferences";
import type { useHomePreferences } from "./useHomePreferences";
import type { useHomeLibrary } from "./useHomeLibrary";
import type { useHomeActivity } from "./useHomeActivity";
import type { useHomeActions } from "./useHomeActions";
import type { useHomePanels } from "./useHomePanels";

export function useHomeLayout(previous: HomeProps & ReturnType<typeof useHomePreferences> & ReturnType<typeof useHomeLibrary> & ReturnType<typeof useHomeActivity> & ReturnType<typeof useHomeActions> & ReturnType<typeof useHomePanels>) {
  const {
    me,
    widgets,
    todayPanel,
    capturePanel,
    continueSection,
    favoritesSection,
  } = previous;
  const bodyNodes: ReactNode[] = [];
  let row: ReactNode[] = [];
  const flushRow = () => {
    if (!row.length) return;
    bodyNodes.push(
      <div key={"row" + bodyNodes.length} className="home-grid">
        {row}
      </div>,
    );
    row = [];
  };
  const panelNodes: Record<string, ReactNode | null> = { today: todayPanel, capture: capturePanel };
  for (const id of widgets.layout) {
    if (id === "today" || id === "capture") {
      const node = panelNodes[id];
      if (node) row.push(node);
      continue;
    }
    flushRow();
    bodyNodes.push(id === "continue" ? continueSection : favoritesSection);
  }
  flushRow();

  const meta = { user: me.user.email };

  return {
    bodyNodes,
    meta,
  };
}
