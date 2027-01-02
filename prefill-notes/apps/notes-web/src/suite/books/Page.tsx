import { usePageController } from "./usePageController";
import { PageView } from "./PageView";

export function Page(props: Parameters<typeof usePageController>[0]) {
  const controller = usePageController(props);
  return <PageView c={controller} />;
}
export { drawTools, selection, Shape, type Source } from "./page-tools";
