import { lazy } from "react";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./styles.css";
import { App } from "./App";
import { applyTheme } from "./theme";
import { Crashed } from "./Crashed";
import { startReporting } from "./report";
import { installLongPress, registerServiceWorker } from "./device";

applyTheme();
startReporting();
installLongPress();
if (location.pathname.startsWith("/notes/") || location.pathname.startsWith("/books/")) registerServiceWorker();

const Notes = lazy(() => import("./screens/Shell").then((m) => ({ default: m.Shell })));
const Suite = lazy(() => import("./suite/Suite"));

export function NotesProduct() {
  return <Crashed><App Shell={Notes} /></Crashed>;
}

export function SuiteProduct() {
  return <Crashed><App Shell={Suite} /></Crashed>;
}

const Books = lazy(() => import("./suite/books/Books"));
export function BooksProduct() {
  return <Crashed><App Shell={Books} /></Crashed>;
}

const Code = lazy(() => import("../../../../prefill-web/src/products/code/CodeApp").then((m) => ({ default: m.CodeApp })));
export function CodeProduct() {
  return <Crashed><App Shell={Code} /></Crashed>;
}
