import { useTasksAppController } from "./useTasksAppController";
import { TasksAppView } from "./TasksAppView";

export function TasksApp(props: Parameters<typeof useTasksAppController>[0]) {
  const controller = useTasksAppController(props);
  if (!controller || !("__model" in controller)) return controller;
  return <TasksAppView model={controller} />;
}

export { SHOW_DONE } from "./useTasksAppController";

export * from "./useTasksAppController";
