import { useSidebarState } from "./useSidebarState";
import { useSidebarInteractions } from "./useSidebarInteractions";
import { useSidebarRows } from "./useSidebarRows";
import type { SidebarProps } from "./useSidebarState";

export function useSidebarController(props: SidebarProps) {
  const state = useSidebarState({
    ...props,
  });
  const interactions = useSidebarInteractions({
    ...props,
    ...state,
  });
  const rows = useSidebarRows({
    ...props,
    ...state,
    ...interactions,
  });
  return {
    ...props,
    ...state,
    ...interactions,
    ...rows,
  };
}
