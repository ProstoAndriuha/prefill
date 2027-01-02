import { useGroupController } from "./useGroupController";
import { GroupView } from "./GroupView";
export { type GroupCtx } from "./group-tools";

export function Group(props: Parameters<typeof useGroupController>[0]) {
  const controller = useGroupController(props);
  return <GroupView c={controller} />;
}
