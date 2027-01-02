import { useDetailController } from "./useDetailController";
import { DetailView } from "./DetailView";
export { type DetailFocus } from "./useDetailController";

export function Detail(props: Parameters<typeof useDetailController>[0]) {
  const controller = useDetailController(props);
  if (!controller || !("__model" in controller)) return controller;
  return <DetailView c={controller} />;
}

export * from "./useDetailController";
