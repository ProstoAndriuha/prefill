import { lazy, Suspense } from "react";
import { report } from "./report";
import { mount } from "../../../../prefill-web/src/mount";
import { APP_ID } from "./base";

const Product = lazy(() => import("./Product").then((m) => ({
  default: APP_ID === "notes" ? m.NotesProduct : APP_ID === "books" ? m.BooksProduct : m.SuiteProduct,
})));

mount(<Suspense fallback={null}><Product /></Suspense>, (error) => void report("render", error));
