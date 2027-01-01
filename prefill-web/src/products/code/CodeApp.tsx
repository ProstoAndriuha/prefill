import type { ShellProps } from "../../../../prefill-notes/apps/notes-web/src/App";
import { useCodeController } from "./useCodeController";
import { CodeView } from "./CodeView";
import "./code.css";
export function CodeApp(props: ShellProps) {
 const controller = useCodeController(props);
 return <CodeView c={controller} />;
}
