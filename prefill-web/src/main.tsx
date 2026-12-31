import { lazy, Suspense, useSyncExternalStore } from "react";
import { mount } from "./mount";
import { canonicalPath, configureDocument, isSuiteAuth, productFromPath, type ProductId } from "./product";
import { enableSpaRouter, getActiveProduct, getRouteSnapshot, prefetchMe, registerProductPrefetcher, subscribeRoute } from "./spa";
import { isTasksLoadFailure, ProductLoadFailure } from "./tasks-load-failure";
import { isStylesheetFailure, shareProductLoad } from "./product-loader";

const loaders: Record<ProductId, () => Promise<{ default: React.ComponentType }>> = {
  notes: () => import("./products/notes"),
  drive: () => import("./products/drive"),
  books: () => import("./products/books"),
  docs: () => import("./products/docs"),
  sheets: () => import("./products/sheets"),
  journal: () => import("./products/journal"),
  tasks: () => import("./products/tasks"),
  code: () => import("./products/code"),
};

function productEntry(id: ProductId) {
  const load = shareProductLoad(loaders[id]);
  return {
    load,
    Component: lazy(() => load().catch((error: unknown) => {
      if (!isStylesheetFailure(error) && !(id === "tasks" && isTasksLoadFailure(error))) throw error;
      reportRenderError(error);
      return { default: ProductLoadFailure };
    })),
  };
}

const products = {
  notes: productEntry("notes"),
  drive: productEntry("drive"),
  books: productEntry("books"),
  docs: productEntry("docs"),
  sheets: productEntry("sheets"),
  journal: productEntry("journal"),
  tasks: productEntry("tasks"),
  code: productEntry("code"),
};

function warmProduct(id: ProductId) {
  // Surface failures only when the user opens this product.
  void products[id].load().catch(() => {});
}
registerProductPrefetcher(warmProduct);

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
  const Product = products[product].Component;
  const isHome = product === "drive" && route.includes("home=1");
  const routeKey = product === "drive" ? (isHome ? "home" : "drive") : product;
  return (
    <Suspense fallback={null}>
      <Product key={routeKey} />
    </Suspense>
  );
}

mount(<SuiteRoot />, reportRenderError);
