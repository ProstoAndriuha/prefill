import { useShareDialogController } from "./useShareDialogController";
import { ShareDialogView } from "./ShareDialogView";

export function ShareDialog(props: Parameters<typeof useShareDialogController>[0]) {
  const controller = useShareDialogController(props);
  return <ShareDialogView c={controller} />;
}
