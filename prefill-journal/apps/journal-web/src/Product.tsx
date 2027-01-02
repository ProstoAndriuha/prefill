import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "@fontsource-variable/newsreader";
import styles from "./styles.css?inline";
import { useProductStyles } from "../../../../prefill-web/src/useProductStyles";
import { App } from "./App";
import { applyTheme } from "./theme";
import { Crashed } from "./Crashed";
import { startReporting } from "./report";
import { installLongPress, registerServiceWorker } from "./device";

applyTheme();
startReporting();
installLongPress();
registerServiceWorker();

export default function Product() {
  useProductStyles(styles);
  return <Crashed><App /></Crashed>;
}
