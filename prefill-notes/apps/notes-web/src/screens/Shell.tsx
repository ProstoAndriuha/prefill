import "../reading-motion.css";
import { useShellController } from "./useShellController";
import { ShellView } from "./ShellView";

export function Shell(props: Parameters<typeof useShellController>[0]) {
  const controller = useShellController(props);
  return <ShellView c={controller} />;
}
