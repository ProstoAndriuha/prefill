import { useQuickAddController } from "./useQuickAddController";
import { QuickAddView } from "./QuickAddView";
export { type QuickDefaults } from "./useQuickAddController";

export function QuickAdd(props: Parameters<typeof useQuickAddController>[0]) {
  const controller = useQuickAddController(props);
  if (!controller || !("__model" in controller)) return controller;
  return <QuickAddView c={controller} />;
}

export * from "./useQuickAddController";
