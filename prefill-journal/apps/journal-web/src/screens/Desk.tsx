import { useDeskController } from "./useDeskController";
import { DeskView } from "./DeskView";

export function Desk(props: Parameters<typeof useDeskController>[0]) {
  const controller = useDeskController(props);
  if (!controller || !("__model" in controller)) return controller;
  return <DeskView c={controller} />;
}

export * from "./useDeskController";
