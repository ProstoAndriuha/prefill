import { lazy, Suspense } from "react";
import { mount } from "./mount";
import { canonicalPath, configureDocument, productFromPath } from "./product";
import { isTasksLoadFailure, TasksLoadFailure } from "./tasks-load-failure";

const products = {
  notes: lazy(() => import("./products/notes")),
  drive: lazy(() => import("./products/drive")),
  books: lazy(() => import("./products/books")),
  docs: lazy(() => import("./products/docs")),
  sheets: lazy(() => import("./products/sheets")),
  journal: lazy(() => import("./products/journal")),
  tasks: lazy(() => import("./products/tasks").catch((error: unknown) => {
    if (!isTasksLoadFailure(error)) throw error;
    reportRenderError(error);
    return { default: TasksLoadFailure };
  })),
  code: lazy(() => import("./products/code")),
};

const path = canonicalPath(location.pathname);
if (path !== location.pathname) history.replaceState(history.state, "", path + location.search + location.hash);
const product = productFromPath(path);
configureDocument(product);
const Product = products[product];
const reporters = {
  notes: () => import("../../prefill-notes/apps/notes-web/src/report"),
  drive: () => import("../../prefill-notes/apps/notes-web/src/report"),
  books: () => import("../../prefill-notes/apps/notes-web/src/report"),
  docs: () => import("../../prefill-notes/apps/notes-web/src/report"),
  sheets: () => import("../../prefill-notes/apps/notes-web/src/report"),
  journal: () => import("../../prefill-journal/apps/journal-web/src/report"),
  tasks: () => import("../../prefill-tasks/apps/tasks-web/src/report"),
  code: () => import("../../prefill-notes/apps/notes-web/src/report"),
};
function reportRenderError(error: unknown) {
  console.error(error);
  void reporters[product]().then(({ report }) => report("render", error));
}

mount(<Suspense fallback={null}><Product /></Suspense>, reportRenderError);
