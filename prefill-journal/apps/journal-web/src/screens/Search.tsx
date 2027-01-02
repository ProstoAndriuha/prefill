import { useSearchController } from "./useSearchController";
import { SearchView } from "./SearchView";

export function Search(props: Parameters<typeof useSearchController>[0]) {
  const controller = useSearchController(props);
  if (!controller || !("__model" in controller)) return controller;
  return <SearchView c={controller} />;
}

export * from "./useSearchController";
