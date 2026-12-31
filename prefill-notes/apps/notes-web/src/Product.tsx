import { lazy } from "react";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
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
if (/^\/(notes|drive|docs|sheets|books|code)\//.test(location.pathname)) registerServiceWorker();

const loadNotes = () => import("./screens/Shell").then((m) => ({ default: m.Shell }));
let warmNotes = typeof location !== "undefined" && location.pathname.startsWith("/notes/") ? loadNotes() : undefined;
if (warmNotes) void warmNotes.catch(() => { warmNotes = undefined; });
const Notes = lazy(() => warmNotes ?? loadNotes());

const loadSuite = () => import("./suite/Suite");
let warmSuite = typeof location !== "undefined" && /^\/(drive|docs|sheets)\//.test(location.pathname) ? loadSuite() : undefined;
if (warmSuite) void warmSuite.catch(() => { warmSuite = undefined; });
const Suite = lazy(() => warmSuite ?? loadSuite());

export function NotesProduct() {
  useProductStyles(styles);
  return <Crashed><App Shell={Notes} /></Crashed>;
}

export function SuiteProduct() {
  useProductStyles(styles);
  return <Crashed><App Shell={Suite} /></Crashed>;
}

const loadBooks = () => import("./suite/books/Books");
let warmBooks = typeof location !== "undefined" && location.pathname.startsWith("/books/") ? loadBooks() : undefined;
if (warmBooks) void warmBooks.catch(() => { warmBooks = undefined; });
const Books = lazy(() => warmBooks ?? loadBooks());
export function BooksProduct() {
  useProductStyles(styles);
  return <Crashed><App Shell={Books} /></Crashed>;
}

const loadCode = () => import("../../../../prefill-web/src/products/code/CodeApp").then((m) => ({ default: m.CodeApp }));
// Download the Code shell while the account check runs. Rendering remains
// gated by App's account and vault checks.
let warmCode = typeof location !== "undefined" && location.pathname.startsWith("/code/") ? loadCode() : undefined;
if (warmCode) void warmCode.catch(() => { warmCode = undefined; });
const Code = lazy(() => warmCode ?? loadCode());
export function CodeProduct() {
  useProductStyles(styles);
  return <Crashed><App Shell={Code} /></Crashed>;
}
