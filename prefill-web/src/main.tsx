import { lazy, Suspense, useSyncExternalStore } from "react";
import { mount } from "./mount";
import { canonicalPath, configureDocument, isSuiteAuth, productFromPath, type ProductId } from "./product";
import { enableSpaRouter, getActiveProduct, getRouteSnapshot, prefetchMe, registerProductPrefetcher, subscribeRoute } from "./spa";
import { isTasksLoadFailure, TasksLoadFailure } from "./tasks-load-failure";

const loaders: Record<ProductId, () => Promise<{ default: React.ComponentType }>> = {
  notes: () => import("./products/notes"),
  drive: () => import("./products/drive"),
  books: () => import("./products/books"),
  docs: () => import("./products/docs"),
  sheets: () => import("./products/sheets"),
  journal: () => import("./products/journal"),
  tasks: () => import("./products/tasks").catch((error: unknown) => {
    if (!isTasksLoadFailure(error)) throw error;
    reportRenderError(error);
    return { default: TasksLoadFailure };
  }),
  code: () => import("./products/code"),
};

const prefetched = new Set<ProductId>();
function warmProduct(id: ProductId) {
  if (prefetched.has(id)) return;
  prefetched.add(id);
  void loaders[id]().catch(() => { prefetched.delete(id); });
}
registerProductPrefetcher(warmProduct);

const products = {
  notes: lazy(loaders.notes),
  drive: lazy(loaders.drive),
  books: lazy(loaders.books),
  docs: lazy(loaders.docs),
  sheets: lazy(loaders.sheets),
  journal: lazy(loaders.journal),
  tasks: lazy(loaders.tasks),
  code: lazy(loaders.code),
};

const path = canonicalPath(location.pathname);
if (path !== location.pathname) history.replaceState(history.state, "", path + location.search + location.hash);
const initialProduct = productFromPath(path);
configureDocument(initialProduct);
enableSpaRouter();
// Start loading the active product chunk AND fetching the session profile in parallel at t=0.
warmProduct(initialProduct);
if (!isSuiteAuth(path) && !/^\/(?:notes|drive|docs|sheets|books|journal|tasks|code)\/(?:login|signup|recover|terms|privacy|verify|confirm-email|s\/)/.test(path)) {
  prefetchMe(initialProduct);
}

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
  const current = getActiveProduct();
  void reporters[current]().then(({ report }) => report("render", error));
}

function SuiteRoot() {
  const route = useSyncExternalStore(subscribeRoute, getRouteSnapshot, getRouteSnapshot);
  const product = getActiveProduct();
  const Product = products[product];
  const isHome = product === "drive" && route.includes("home=1");
  const routeKey = product === "drive" ? (isHome ? "home" : "drive") : product;
  return (
    <Suspense fallback={null}>
      <Product key={routeKey} />
    </Suspense>
  );
}

mount(<SuiteRoot />, reportRenderError);
