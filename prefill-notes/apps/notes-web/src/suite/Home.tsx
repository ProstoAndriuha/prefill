import { useHomeController } from "./useHomeController";
import { HomeView } from "./HomeView";
export { tasksToday } from "./home-tools";

export function HomeDashboard(props: Parameters<typeof useHomeController>[0]) {
  const controller = useHomeController(props);
  return <HomeView c={controller} />;
}
