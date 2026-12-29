/** The app lives under its own path on the prefill origin: /notes/, /journal/, /tasks/. */
/** This app's id on the prefill origin: its path and its id in the accounts APPS list. */
import { isSuiteAuth } from "../../../../prefill-web/src/product";
export const suiteAuth = isSuiteAuth(location.pathname);
const route = suiteAuth ? "drive" : location.pathname.split("/")[1];
export type AppId = "notes" | "drive" | "docs" | "sheets" | "books" | "code";
export const APP_ID: AppId = route === "drive" || route === "docs" || route === "sheets" || route === "books" || route === "code" ? route : "notes";
export const BASE = "/" + APP_ID + "/";
export const APP_NAME = APP_ID[0].toUpperCase() + APP_ID.slice(1);
document.title = suiteAuth ? "Prefill Account" : "prefill " + APP_NAME;

// One build serves Notes, Drive, Docs and Sheets. Keep the document metadata in step with the
// path so installs, bookmarks and link previews describe the app actually being opened.
const APP_META: Record<AppId, { description: string; manifest: string }> = {
  notes: {
    description: "Notes, drawings and PDFs, encrypted in your browser before they're saved.",
    manifest: "manifest.webmanifest",
  },
  drive: {
    description: "Manage encrypted files, folders and attachments across prefill.",
    manifest: "manifest-drive.webmanifest",
  },
  docs: {
    description: "Write and export encrypted documents with Tiptap.",
    manifest: "manifest-docs.webmanifest",
  },
  books: { description: "Read and annotate PDF and EPUB books in Drive.", manifest: "manifest-books.webmanifest" },
  sheets: {
    description: "Edit encrypted spreadsheets with IronCalc and import or export Excel and CSV files.",
    manifest: "manifest-sheets.webmanifest",
  },
  code: {
    description: "Async cloud coding agent threads powered by ruy and isolated sandboxes.",
    manifest: "manifest.webmanifest",
  },
};
const meta = APP_META[APP_ID];
const setMeta = (selector: string, content: string) => document.querySelector(selector)?.setAttribute("content", content);
setMeta('meta[name="description"]', meta.description);
setMeta('meta[name="prefill-app"]', APP_ID);
setMeta('meta[name="apple-mobile-web-app-title"]', APP_NAME);
const manifestLink = document.querySelector('link[rel="manifest"]');
const currentManifest = manifestLink?.getAttribute("href") ?? "";
if (manifestLink && (APP_ID === "notes" || currentManifest.startsWith("/notes/"))) {
  manifestLink.setAttribute("href", `${BASE}${meta.manifest}`);
}

/** An app path (like "/login") as a full address on this origin. */
export const appPath = (path = "/") => suiteAuth && isSuiteAuth(path) ? path : `${BASE}${path.replace(/^\/+/, "")}`;

/** The current in-app path without the base: "/notes/login" → "/login", "/notes/" → "/". */
export function routePath(pathname = location.pathname): string {
  const root = BASE.slice(0, -1);
  if (pathname === root) return "/";
  return pathname.startsWith(BASE) ? `/${pathname.slice(BASE.length)}` : pathname;
}
