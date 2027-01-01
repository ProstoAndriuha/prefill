import { useSidebarController } from "./useSidebarController";
import { SidebarView } from "./SidebarView";

export function Sidebar(props: Parameters<typeof useSidebarController>[0]) {
  const controller = useSidebarController(props);
  return <SidebarView c={controller} />;
}
